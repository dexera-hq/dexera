mod support;

use axum::{body::Body, http::Request};
use dexera_api::{
    auth::credentials::SessionToken,
    clock::{Clock, days},
    store::AuthStore,
};
use serde_json::json;
use support::TestApp;

const VISIBILITY: &str = "/v1/account/profile-visibility";

async fn public(app: &TestApp, username: &str) -> (u16, serde_json::Value) {
    let response = app
        .send(
            Request::get(format!("/v1/profiles/{username}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
    assert_eq!(response.headers()["cache-control"], "no-store");
    let status = response.status().as_u16();
    use http_body_util::BodyExt;
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn profiles_are_private_by_default_and_publication_exposes_only_the_minimal_projection() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    assert_eq!(
        app.authorized_json("GET", VISIBILITY, &alice, None).await.1,
        json!({"public":false})
    );
    assert_eq!(public(&app, "alice").await, public(&app, "unknown").await);
    assert_eq!(
        app.authorized_json("PUT", VISIBILITY, &alice, Some(json!({"public":true})))
            .await,
        (200, json!({"public":true}))
    );
    assert_eq!(
        public(&app, "ALICE").await,
        (200, json!({"username":"alice"}))
    );
    assert_eq!(
        app.authorized_json("GET", VISIBILITY, &bob, None).await.1,
        json!({"public":false})
    );
    assert_eq!(public(&app, "bobby").await.0, 404);
    app.authorized_json(
        "PUT",
        "/v1/account/username",
        &alice,
        Some(json!({"username":"alice_new"})),
    )
    .await;
    assert_eq!(public(&app, "alice").await.0, 404);
    assert_eq!(public(&app, "alice_new").await.0, 200);
    assert_eq!(
        app.authorized_json("PUT", VISIBILITY, &alice, Some(json!({"public":false})))
            .await
            .0,
        200
    );
    assert_eq!(
        public(&app, "alice_new").await,
        public(&app, "unknown").await
    );
}

#[tokio::test]
async fn visibility_rejects_untrusted_payloads_other_owners_expired_sessions_and_outages() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    assert_eq!(
        app.authorized_json("PUT", VISIBILITY, "missing", Some(json!({"public":true})))
            .await
            .0,
        401
    );
    for body in [
        json!({}),
        json!({"public":"true"}),
        json!({"public":1}),
        json!({"public":true,"account":"bobby"}),
    ] {
        assert_eq!(
            app.authorized_json("PUT", VISIBILITY, &alice, Some(body))
                .await
                .0,
            400
        );
    }
    let alice_id = app.store.account_named("alice").unwrap().id;
    let alice_token = SessionToken::parse(&alice).unwrap().digest();
    let bob_token = SessionToken::parse(&bob).unwrap().digest();
    assert!(
        !app.store
            .update_profile_visibility(alice_id, &bob_token, true, app.clock.now())
            .await
            .unwrap()
    );
    assert!(
        !app.store
            .update_profile_visibility(alice_id, &alice_token, true, app.clock.now() + days(31))
            .await
            .unwrap()
    );
    app.authorized_json("DELETE", "/v1/auth/session", &alice, None)
        .await;
    assert!(
        !app.store
            .update_profile_visibility(alice_id, &alice_token, true, app.clock.now())
            .await
            .unwrap()
    );
    assert_eq!(public(&app, "alice").await.0, 404);
    app.store.set_unavailable(true);
    assert_eq!(
        app.authorized_json("GET", VISIBILITY, &bob, None).await.0,
        503
    );
    assert_eq!(
        app.authorized_json("PUT", VISIBILITY, &bob, Some(json!({"public":true})))
            .await
            .0,
        503
    );
    assert_eq!(public(&app, "alice").await.0, 503);
}
