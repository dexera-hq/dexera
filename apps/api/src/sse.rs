//! Server-sent events. Each event is one `data:` line of JSON that the client validates against
//! the contract. Streams are finite: routes bound them and clients reconnect.

use std::{convert::Infallible, future::Future, sync::Arc, time::Duration};

use axum::{
    body::{Body, Bytes},
    http::{HeaderValue, header},
    response::{IntoResponse, Response},
};
use futures_util::{Stream, StreamExt, stream};
use serde::Serialize;

use crate::{
    clock::{Clock, Timer, Timestamp},
    error::ErrorBody,
};

pub const CONTENT_TYPE: &str = "text/event-stream; charset=utf-8";

/// How often a polling stream reads.
pub const POLL: Duration = Duration::from_secs(1);
/// A polling stream ends after this many reads (about ten minutes); clients reconnect.
pub const MAX_POLLS: usize = 600;
/// A quiet polling stream sends a heartbeat every this many reads, and on its first read, so
/// clients and proxies know it is open. It checks that it may go on as often, from its first read.
pub const HEARTBEAT_POLLS: usize = 15;
/// The reconnection delay polling streams ask clients to wait.
pub const POLL_RETRY: Duration = Duration::from_secs(2);

/// An SSE response for `events`. `retry` is the reconnection delay the client should use.
pub fn response<S>(events: S, retry: Duration) -> Response
where
    S: Stream + Send + 'static,
    S::Item: Serialize + Send,
{
    let preamble = stream::once(async move { format!("retry: {}\n\n", retry.as_millis()) });
    let frames = events.filter_map(|event| async move { frame(&event) });
    let body = preamble
        .chain(frames)
        .map(|text| Ok::<_, Infallible>(Bytes::from(text)));
    let mut response = Body::from_stream(body).into_response();
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(CONTENT_TYPE));
    // no-transform keeps compressing proxies (including Next's) from buffering the stream.
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, no-transform"),
    );
    headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    response
}

/// What paces a polling stream and when it must end.
pub struct Pacing {
    pub timer: Arc<dyn Timer>,
    pub clock: Arc<dyn Clock>,
    /// The session's expiry. Nothing is sent past it; the reconnect is refused and signs out.
    pub expires_at: Timestamp,
}

/// The two events every polling stream sends besides its own, in the domain's event type.
pub struct Signals<E> {
    pub heartbeat: fn() -> E,
    /// The last event of a stream that failed.
    pub error: fn(ErrorBody) -> E,
}

/// Where a polling stream is: the domain's own `state` and the stream's counters.
struct Polls<S> {
    state: S,
    polls: usize,
    /// Reads since the last event.
    quiet: usize,
    /// Reads since `allowed` was last asked.
    unchecked: usize,
    ended: bool,
}

/// A stream that reads every `POLL` with `read`, which takes the domain's state (such as the
/// last id sent) and gives it back with the events it found. It ends after `MAX_POLLS` reads,
/// at the session's expiry, when `allowed` says no (asked on the first read and every
/// `HEARTBEAT_POLLS` after: the session ended, or what it watches is gone), or on an error,
/// which it sends as its last event. A quiet stream sends a heartbeat.
pub fn polling<S, E, Allowed, AllowedFuture, Read, ReadFuture>(
    pacing: Pacing,
    state: S,
    signals: Signals<E>,
    allowed: Allowed,
    read: Read,
) -> impl Stream<Item = E> + Send + 'static
where
    S: Send + 'static,
    E: Send + 'static,
    Allowed: Fn() -> AllowedFuture + Send + Sync + 'static,
    AllowedFuture: Future<Output = Result<bool, ErrorBody>> + Send + 'static,
    Read: Fn(S) -> ReadFuture + Send + Sync + 'static,
    ReadFuture: Future<Output = (S, Result<Vec<E>, ErrorBody>)> + Send + 'static,
{
    let shared = Arc::new((pacing, signals, allowed, read));
    let start = Polls {
        state,
        polls: 0,
        quiet: HEARTBEAT_POLLS - 1,
        unchecked: HEARTBEAT_POLLS - 1,
        ended: false,
    };
    stream::unfold(start, move |mut polls| {
        let shared = shared.clone();
        async move {
            let (pacing, signals, allowed, read) = &*shared;
            if polls.ended || polls.polls >= MAX_POLLS {
                return None;
            }
            if polls.polls > 0 {
                pacing.timer.sleep(POLL).await;
            }
            if pacing.clock.now() >= pacing.expires_at {
                return None;
            }
            polls.polls += 1;
            polls.unchecked += 1;
            if polls.unchecked >= HEARTBEAT_POLLS {
                polls.unchecked = 0;
                match allowed().await {
                    Ok(true) => {}
                    // The reconnect is refused and says why (401 or 404).
                    Ok(false) => return None,
                    Err(error) => {
                        polls.ended = true;
                        return Some((vec![(signals.error)(error)], polls));
                    }
                }
            }
            let (state, result) = read(polls.state).await;
            polls.state = state;
            let events = match result {
                Ok(events) if events.is_empty() => {
                    polls.quiet += 1;
                    if polls.quiet < HEARTBEAT_POLLS {
                        Vec::new()
                    } else {
                        polls.quiet = 0;
                        vec![(signals.heartbeat)()]
                    }
                }
                Ok(events) => {
                    polls.quiet = 0;
                    events
                }
                Err(error) => {
                    polls.ended = true;
                    vec![(signals.error)(error)]
                }
            };
            Some((events, polls))
        }
    })
    .flat_map(stream::iter)
}

/// JSON never contains a raw line break, so every event fits on one `data:` line.
fn frame(event: &impl Serialize) -> Option<String> {
    match serde_json::to_string(event) {
        Ok(json) => Some(format!("data: {json}\n\n")),
        Err(_) => {
            tracing::error!("sse_event_not_serializable");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn events_are_single_data_lines() {
        let framed = frame(&json!({"text": "two\nlines"})).unwrap();
        assert_eq!(framed, "data: {\"text\":\"two\\nlines\"}\n\n");
    }
}
