//! Server-sent events. Each event is one `data:` line of JSON that the client validates against
//! the contract. Streams are finite: routes bound them and clients reconnect.

use std::{convert::Infallible, time::Duration};

use axum::{
    body::{Body, Bytes},
    http::{HeaderValue, header},
    response::{IntoResponse, Response},
};
use futures_util::{Stream, StreamExt, stream};
use serde::Serialize;

pub const CONTENT_TYPE: &str = "text/event-stream; charset=utf-8";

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
