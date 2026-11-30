use axum::{
    body::Body,
    http::{Request, StatusCode},
};
mod support;

use dexera_api::{AppState, router, telemetry::REQUEST_ID_HEADER};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

#[tokio::test]
async fn health_endpoints_report_liveness_and_dependency_readiness() {
    let app = support::TestApp::new();
    for path in ["/healthz", "/readyz"] {
        let response = app
            .router
            .clone()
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
async fn readiness_fails_without_configuration_or_database() {
    let unconfigured = router(AppState::unconfigured())
        .oneshot(Request::get("/readyz").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(unconfigured.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(
        support::body_json(unconfigured).await,
        json!({"status": "unavailable", "service": "dexera-api"})
    );

    let app = support::TestApp::new();
    app.store.set_unavailable(true);
    let (status, _) = app
        .request_json(Request::get("/readyz").body(Body::empty()).unwrap())
        .await;
    assert_eq!(status, 503);
    let liveness = app
        .send(Request::get("/healthz").body(Body::empty()).unwrap())
        .await;
    assert_eq!(liveness.status(), StatusCode::OK);
}

/// The router and the document come from one route list; this proves the router serves every
/// documented operation and no undocumented method on its path.
#[tokio::test]
async fn the_router_serves_every_documented_operation() {
    let document = serde_json::to_value(dexera_api::openapi()).unwrap();
    for (path, item) in document["paths"].as_object().unwrap() {
        for method in ["get", "post", "put", "patch", "delete"] {
            let response = router(AppState::unconfigured())
                .oneshot(
                    Request::builder()
                        .method(method.to_uppercase().as_str())
                        .uri(path)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            let served = !matches!(
                response.status(),
                StatusCode::NOT_FOUND | StatusCode::METHOD_NOT_ALLOWED
            );
            assert_eq!(served, item.get(method).is_some(), "{method} {path}");
        }
    }
}

#[tokio::test]
async fn an_unknown_route_returns_404_with_a_request_id() {
    let response = router(AppState::unconfigured())
        .oneshot(Request::get("/missing").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert!(Uuid::parse_str(response.headers()[REQUEST_ID_HEADER].to_str().unwrap()).is_ok());
}

#[tokio::test]
async fn a_valid_request_id_is_propagated() {
    let request_id = Uuid::new_v4().to_string();
    let response = router(AppState::unconfigured())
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
        let response = router(AppState::unconfigured())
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
    let response = router(AppState::unconfigured())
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
fn the_committed_contracts_match_the_rust_api() {
    let generated = serde_json::to_value(dexera_api::contracts()).unwrap();
    let committed = [
        ("openapi", include_str!("../../../contracts/openapi.json")),
        ("settings", include_str!("../../../contracts/settings.json")),
        ("reads", include_str!("../../../contracts/reads.json")),
    ];
    for (name, text) in committed {
        let committed: Value = serde_json::from_str(text).unwrap();
        assert_eq!(
            generated[name], committed,
            "Run pnpm contracts:generate and commit the generated changes"
        );
    }
}

#[test]
fn the_contract_documents_the_client_header_the_api_reads() {
    let document = serde_json::to_value(dexera_api::openapi()).unwrap();
    let parameters = &document["paths"]["/v1/auth/email-codes"]["post"]["parameters"];
    assert_eq!(parameters[0]["in"], "header");
    assert_eq!(parameters[0]["name"], dexera_api::auth::CLIENT_HEADER);
    let headers = &document["paths"]["/healthz"]["get"]["responses"]["200"]["headers"];
    assert!(headers.get(REQUEST_ID_HEADER).is_some(), "{headers}");
}
