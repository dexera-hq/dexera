// A separate test binary isolates tracing's global callsite cache from tests without subscribers.
use std::{
    io::{self, Write},
    sync::{Arc, Mutex},
};

use axum::{body::Body, http::Request};
use dexera_api::{AppState, router, telemetry::REQUEST_ID_HEADER};
use serde_json::Value;
use tower::ServiceExt;
use tracing::instrument::WithSubscriber;

#[derive(Clone)]
struct CapturedLogs(Arc<Mutex<Vec<u8>>>);

impl Write for CapturedLogs {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn request_logs_exclude_paths_queries_headers_and_payloads() {
    let captured = Arc::new(Mutex::new(Vec::new()));
    let writer = CapturedLogs(Arc::clone(&captured));
    let subscriber = tracing_subscriber::fmt()
        .json()
        .without_time()
        .with_target(false)
        .with_span_list(false)
        .with_writer(move || writer.clone())
        .finish();
    let response = router(AppState::unconfigured())
        .oneshot(
            Request::post("/private-path?token=private-query")
                .header("authorization", "Bearer private-header")
                .header(REQUEST_ID_HEADER, "private-correlation")
                .body(Body::from("private-payload"))
                .unwrap(),
        )
        .with_subscriber(subscriber)
        .await
        .unwrap();
    let request_id = response.headers()[REQUEST_ID_HEADER].to_str().unwrap();
    let logs = String::from_utf8(captured.lock().unwrap().clone()).unwrap();
    assert!(
        !logs.contains("private-"),
        "private request data was logged"
    );
    let event: Value = serde_json::from_str(logs.trim()).unwrap();
    assert_eq!(event["fields"]["message"], "request_completed");
    assert_eq!(event["fields"]["status"], 404);
    assert_eq!(event["span"]["route"], "<unmatched>");
    assert_eq!(event["span"]["request_id"], request_id);
}
