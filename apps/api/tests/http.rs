use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use dexera_api::{router, telemetry::REQUEST_ID_HEADER};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

#[tokio::test]
async fn health_endpoints_report_only_the_api_process() {
    for path in ["/healthz", "/readyz"] {
        let response = router()
            .oneshot(Request::get(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()["content-type"], "application/json");
        let request_id = response.headers()[REQUEST_ID_HEADER].to_str().unwrap();
        assert_eq!(Uuid::parse_str(request_id).unwrap().get_version_num(), 4);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(
            serde_json::from_slice::<Value>(&body).unwrap(),
            json!({"status": "ok", "service": "dexera-api"})
        );
    }
}

#[tokio::test]
async fn an_unknown_route_returns_404_with_a_request_id() {
    let response = router()
        .oneshot(Request::get("/missing").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert!(Uuid::parse_str(response.headers()[REQUEST_ID_HEADER].to_str().unwrap()).is_ok());
}

#[tokio::test]
async fn a_valid_request_id_is_propagated() {
    let request_id = Uuid::new_v4().to_string();
    let response = router()
        .oneshot(
            Request::get("/healthz")
                .header(REQUEST_ID_HEADER, &request_id)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.headers()[REQUEST_ID_HEADER], request_id);
}

#[tokio::test]
async fn untrusted_or_duplicate_request_ids_are_replaced() {
    for supplied in ["private-user-token", "", "1c32f914cd2c4ea190d668458f7bf619"] {
        let response = router()
            .oneshot(
                Request::get("/healthz")
                    .header(REQUEST_ID_HEADER, supplied)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let received = response.headers()[REQUEST_ID_HEADER].to_str().unwrap();
        assert_ne!(received, supplied);
        assert_eq!(Uuid::parse_str(received).unwrap().get_version_num(), 4);
    }

    let first = Uuid::new_v4().to_string();
    let second = Uuid::new_v4().to_string();
    let response = router()
        .oneshot(
            Request::get("/healthz")
                .header(REQUEST_ID_HEADER, &first)
                .header(REQUEST_ID_HEADER, &second)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let received = response.headers()[REQUEST_ID_HEADER].to_str().unwrap();
    assert_ne!(received, first);
    assert_ne!(received, second);
    assert!(Uuid::parse_str(received).is_ok());
}

#[test]
fn the_committed_contract_matches_the_rust_api() {
    let generated = serde_json::to_value(dexera_api::openapi()).unwrap();
    let committed: Value =
        serde_json::from_str(include_str!("../../../contracts/openapi.json")).unwrap();
    assert_eq!(
        generated, committed,
        "Run cargo run --locked -p dexera-api --bin export-openapi > contracts/openapi.json"
    );
}
