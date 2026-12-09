//! Server-sent events. Each event is one `data:` line of JSON that the client validates against
//! the contract. Streams are finite: routes bound them and clients reconnect.

use std::{
    convert::Infallible,
    future::Future,
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering},
    },
    time::Duration,
};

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
    plan,
};

pub const CONTENT_TYPE: &str = "text/event-stream; charset=utf-8";

/// How often a polling stream reads.
pub const POLL: Duration = Duration::from_secs(1);
/// A polling stream ends after this many reads (about ten minutes) at most; clients reconnect.
pub const MAX_POLLS: usize = 600;
/// A quiet polling stream sends a heartbeat this often, and on its first read, so clients and
/// proxies know it is open. It checks that it may go on as often, from its first read.
pub const HEARTBEAT: Duration = Duration::from_secs(15);
/// After an event, a stream that slows down while quiet reads at its active pace for this long.
pub const ACTIVE: Duration = Duration::from_secs(30);

/// D1 queries a stream may make, its request's included. Dexera's own bound, far under what the
/// plan allows an invocation: a short stream keeps its CPU time small and bounded under the
/// Worker's `limits.cpu_ms`, and a reconnect checks the session afresh. Reopening costs one request
/// and a few rows, well within the budgets in `plan`.
pub const QUERIES: u32 = 48;
/// Requests to other services a stream may make, on the same grounds.
pub const FETCHES: u32 = 50;
const _: () = assert!(QUERIES < plan::QUERIES_PER_INVOCATION);
const _: () = assert!(FETCHES < plan::FETCHES_PER_INVOCATION);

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

/// What one invocation may still spend on D1 queries. A query counts before it is made, so a
/// stream ends between two reads rather than at the plan's limit.
pub struct Budget(AtomicU32);

impl Default for Budget {
    fn default() -> Self {
        Self(AtomicU32::new(QUERIES))
    }
}

impl Budget {
    /// Runs `query`, which makes one query or one batch.
    pub async fn query<F: Future>(&self, query: F) -> F::Output {
        self.reserve(1);
        query.await
    }

    /// Puts queries aside for a read that does not count its own.
    pub fn reserve(&self, queries: u32) {
        self.0
            .store(self.left().saturating_sub(queries), Ordering::Relaxed);
    }

    pub fn left(&self) -> u32 {
        self.0.load(Ordering::Relaxed)
    }
}

/// How a kind of stream reads.
#[derive(Debug, Clone, Copy)]
pub struct Rhythm {
    /// The most reads, `MAX_POLLS` or fewer.
    pub polls: usize,
    /// How often to read for `ACTIVE` after an event.
    pub active: Duration,
    /// How often to read while nothing happens: `active`, or longer for streams that only relay.
    pub quiet: Duration,
    /// The queries one read takes at most, its check included. A stream with fewer left ends.
    pub queries: u32,
}

/// What paces a polling stream and when it must end.
pub struct Pacing {
    pub timer: Arc<dyn Timer>,
    pub clock: Arc<dyn Clock>,
    /// The session's expiry. Nothing is sent past it; the reconnect is refused and signs out.
    pub expires_at: Timestamp,
    pub budget: Arc<Budget>,
    pub rhythm: Rhythm,
}

/// The two events every polling stream sends besides its own, in the domain's event type.
pub struct Signals<E> {
    pub heartbeat: fn() -> E,
    /// The last event of a stream that failed.
    pub error: fn(ErrorBody) -> E,
}

/// Where a polling stream is: the domain's own `state` and the stream's counters. Times are what
/// it has waited, which leaves out how long its reads take.
struct Polls<S> {
    state: S,
    polls: usize,
    /// Since the last event of any kind.
    silent: Duration,
    /// Since the last event that is not a heartbeat.
    quiet: Duration,
    /// Since `allowed` was last asked.
    unchecked: Duration,
    ended: bool,
}

/// A stream that reads every `rhythm.active` (every `rhythm.quiet` while nothing happens) with `read`,
/// which takes the domain's state (such as the last id sent) and gives it back with the events it
/// found, or nothing to end the stream. It ends after `rhythm.polls` reads, before its query
/// budget runs out, at the session's expiry, when `allowed` says no (asked on the first read and
/// every `HEARTBEAT` after: the session ended, or what it watches is gone), or on an error, which
/// it sends as its last event. A quiet stream sends a heartbeat. `allowed` and `read` query
/// on the budget themselves.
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
    ReadFuture: Future<Output = (S, Result<Option<Vec<E>>, ErrorBody>)> + Send + 'static,
{
    let shared = Arc::new((pacing, signals, allowed, read));
    let start = Polls {
        state,
        polls: 0,
        silent: HEARTBEAT,
        quiet: ACTIVE,
        unchecked: HEARTBEAT,
        ended: false,
    };
    stream::unfold(start, move |mut polls| {
        let shared = shared.clone();
        async move {
            let (pacing, signals, allowed, read) = &*shared;
            if polls.ended
                || polls.polls >= pacing.rhythm.polls
                || pacing.budget.left() < pacing.rhythm.queries
            {
                return None;
            }
            let pace = if polls.quiet >= ACTIVE {
                pacing.rhythm.quiet
            } else {
                pacing.rhythm.active
            };
            if polls.polls > 0 {
                pacing.timer.sleep(pace).await;
                polls.silent += pace;
                polls.quiet += pace;
                polls.unchecked += pace;
            }
            if pacing.clock.now() >= pacing.expires_at {
                return None;
            }
            polls.polls += 1;
            // Due now when the next read would be too late.
            let due = |since: Duration| since + pace > HEARTBEAT;
            if due(polls.unchecked) {
                polls.unchecked = Duration::ZERO;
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
                Ok(None) => return None,
                Ok(Some(events)) if events.is_empty() => {
                    if due(polls.silent) {
                        polls.silent = Duration::ZERO;
                        vec![(signals.heartbeat)()]
                    } else {
                        Vec::new()
                    }
                }
                Ok(Some(events)) => {
                    polls.silent = Duration::ZERO;
                    polls.quiet = Duration::ZERO;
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
