use std::time::Instant;

use axum::{
    extract::{MatchedPath, Request},
    http::{HeaderMap, HeaderValue},
    middleware::Next,
    response::Response,
};
use tracing::Instrument;
use uuid::Uuid;

pub const REQUEST_ID_HEADER: &str = "x-request-id";

/// A validated correlation identifier made available to downstream handlers.
#[derive(Debug, Clone, Copy)]
pub struct RequestId(pub Uuid);

pub fn init() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    tracing_subscriber::fmt()
        .json()
        .with_max_level(tracing::Level::INFO)
        .with_target(false)
        .with_current_span(true)
        .with_span_list(false)
        .with_writer(std::io::stderr)
        .try_init()
}

pub async fn request_context(mut request: Request, next: Next) -> Response {
    let request_id = canonical_request_id(request.headers()).unwrap_or_else(Uuid::new_v4);
    let request_id_text = request_id.to_string();
    // UUID formatting uses only ASCII digits and hyphens, so it is always a valid header.
    let request_id_header = HeaderValue::from_str(&request_id_text)
        .expect("a formatted UUID is always a valid HTTP header");
    request
        .headers_mut()
        .insert(REQUEST_ID_HEADER, request_id_header.clone());
    request.extensions_mut().insert(RequestId(request_id));

    // Route templates are safe to log; raw paths, queries, headers and payloads are not.
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map_or("<unmatched>", MatchedPath::as_str);
    let span = tracing::info_span!(
        "http_request",
        request_id = %request_id,
        method = %request.method(),
        route,
    );

    async move {
        let started = Instant::now();
        let mut response = next.run(request).await;
        response
            .headers_mut()
            .insert(REQUEST_ID_HEADER, request_id_header);
        tracing::info!(
            status = response.status().as_u16(),
            duration_us = started.elapsed().as_micros() as u64,
            "request_completed"
        );
        response
    }
    .instrument(span)
    .await
}

fn canonical_request_id(headers: &HeaderMap) -> Option<Uuid> {
    let mut values = headers.get_all(REQUEST_ID_HEADER).iter();
    let value = values.next()?.to_str().ok()?;
    if values.next().is_some() {
        return None;
    }
    let id = Uuid::parse_str(value).ok()?;
    // Reject alternative encodings and arbitrary caller-controlled strings.
    (id.hyphenated().to_string() == value).then_some(id)
}
