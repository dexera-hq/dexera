mod support;

use std::sync::atomic::Ordering;

use axum::{body::Body, http::Request};
use dexera_api::{
    AppState,
    auth::{
        CLIENT_HEADER, CODE_TTL, MAX_CODE_ATTEMPTS, MAX_CODES_PER_CLIENT, MAX_CODES_PER_EMAIL,
        RATE_WINDOW, RESEND_COOLDOWN, SESSION_TTL,
        credentials::{EmailAddress, EmailCode, SessionToken},
    },
    mail::{resend_payload, sign_in_code_email},
    router,
    store::CodeId,
};
use serde_json::{Value, json};
use support::{START, TestApp};
use tower::ServiceExt;

const CODES: &str = "/v1/auth/email-codes";
const SESSION: &str = "/v1/auth/session";

async fn request_code(app: &TestApp, email: &str) -> (u16, Value) {
    app.post_json(CODES, json!({ "email": email })).await
}

async fn verify(app: &TestApp, email: &str, code: &str) -> (u16, Value) {
    app.post_json(SESSION, json!({ "email": email, "code": code }))
        .await
}

fn wrong(code: &str) -> String {
    format!("{:06}", (code.parse::<u32>().unwrap() + 1) % 1_000_000)
}

async fn session(app: &TestApp, token: &str) -> (u16, Value) {
    app.request_json(
        Request::get(SESSION)
            .header("authorization", format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await
}

#[tokio::test]
async fn a_code_signs_in_a_new_account_and_the_session_can_be_ended() {
    let app = TestApp::new();
    let (status, body) = request_code(&app, "  Person@Example.COM ").await;
    assert_eq!(status, 202);
    assert_eq!(
        body,
        json!({
            "expires_in_seconds": CODE_TTL.as_secs(),
            "resend_after_seconds": RESEND_COOLDOWN.as_secs()
        })
    );
    let sent = app.mailer.sent.lock().unwrap()[0].clone();
    assert_eq!(sent.to.as_str(), "person@example.com");
    assert!(sent.text.contains(&app.mailer.last_code()));

    let (status, body) = verify(&app, "person@example.com", &app.mailer.last_code()).await;
    assert_eq!(status, 201);
    assert_eq!(body["account"], json!({"email": "person@example.com"}));
    assert_eq!(body["account_created"], true);
    assert_eq!(body["expires_at_ms"], (START + SESSION_TTL).unix_ms());
    let token = body["token"].as_str().unwrap().to_owned();
    assert!(SessionToken::parse(&token).is_some());

    let (status, body) = session(&app, &token).await;
    assert_eq!(status, 200);
    assert_eq!(body["account"]["email"], "person@example.com");

    let (status, _) = app
        .request_json(
            Request::delete(SESSION)
                .header("authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
    assert_eq!(status, 204);
    let (status, body) = session(&app, &token).await;
    assert_eq!(status, 401);
    assert_eq!(body["error"]["code"], "unauthenticated");
}

#[tokio::test]
async fn returning_accounts_are_reused() {
    let app = TestApp::new();
    request_code(&app, "person@example.com").await;
    verify(&app, "person@example.com", &app.mailer.last_code()).await;
    app.clock.advance(RESEND_COOLDOWN);
    request_code(&app, "PERSON@example.com").await;
    let (status, body) = verify(&app, "person@example.com", &app.mailer.last_code()).await;
    assert_eq!(status, 201);
    assert_eq!(body["account_created"], false);
}

#[tokio::test]
async fn codes_are_single_use_bound_to_the_address_and_expire() {
    let app = TestApp::new();
    request_code(&app, "a@example.com").await;
    let code = app.mailer.last_code();

    let (status, body) = verify(&app, "b@example.com", &code).await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (401, Some("invalid_code"))
    );

    assert_eq!(verify(&app, "a@example.com", &code).await.0, 201);
    let (status, body) = verify(&app, "a@example.com", &code).await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (401, Some("invalid_code"))
    );

    app.clock.advance(RESEND_COOLDOWN);
    request_code(&app, "a@example.com").await;
    let code = app.mailer.last_code();
    app.clock.advance(CODE_TTL);
    let (status, _) = verify(&app, "a@example.com", &code).await;
    assert_eq!(status, 401);
}

#[tokio::test]
async fn a_new_code_replaces_the_previous_one() {
    let app = TestApp::new();
    request_code(&app, "a@example.com").await;
    let first = app.mailer.last_code();
    app.clock.advance(RESEND_COOLDOWN);
    request_code(&app, "a@example.com").await;
    let second = app.mailer.last_code();
    if first != second {
        assert_eq!(verify(&app, "a@example.com", &first).await.0, 401);
    }
    assert_eq!(verify(&app, "a@example.com", &second).await.0, 201);
}

#[tokio::test]
async fn wrong_codes_lock_the_code_after_the_attempt_limit() {
    let app = TestApp::new();
    request_code(&app, "a@example.com").await;
    let code = app.mailer.last_code();
    for _ in 0..MAX_CODE_ATTEMPTS {
        let (status, body) = verify(&app, "a@example.com", &wrong(&code)).await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (401, Some("invalid_code"))
        );
    }
    let (status, body) = verify(&app, "a@example.com", &code).await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (429, Some("too_many_attempts"))
    );
}

#[tokio::test]
async fn code_requests_are_rate_limited_per_address_and_client() {
    let app = TestApp::new();
    assert_eq!(request_code(&app, "a@example.com").await.0, 202);
    let response = app
        .send(
            Request::post(CODES)
                .header("content-type", "application/json")
                .body(Body::from(json!({"email": "a@example.com"}).to_string()))
                .unwrap(),
        )
        .await;
    assert_eq!(response.status(), 429);
    let cooldown = RESEND_COOLDOWN.as_secs();
    assert_eq!(response.headers()["retry-after"], cooldown.to_string());
    let body = support::body_json(response).await;
    assert_eq!(body["error"]["code"], "rate_limited");
    assert_eq!(body["error"]["retry_after_seconds"], cooldown);

    for _ in 1..MAX_CODES_PER_EMAIL {
        app.clock.advance(RESEND_COOLDOWN);
        assert_eq!(request_code(&app, "a@example.com").await.0, 202);
    }
    app.clock.advance(RESEND_COOLDOWN);
    let (status, body) = request_code(&app, "a@example.com").await;
    assert_eq!(status, 429);
    let elapsed = cooldown * u64::from(MAX_CODES_PER_EMAIL);
    assert_eq!(
        body["error"]["retry_after_seconds"],
        RATE_WINDOW.as_secs() - elapsed
    );
    assert_eq!(app.mailer.count(), MAX_CODES_PER_EMAIL as usize);

    let from_client = |email: String| {
        Request::post(CODES)
            .header("content-type", "application/json")
            .header(CLIENT_HEADER, "198.51.100.7")
            .body(Body::from(json!({ "email": email }).to_string()))
            .unwrap()
    };
    for index in 0..MAX_CODES_PER_CLIENT {
        let (status, _) = app
            .request_json(from_client(format!("person{index}@example.com")))
            .await;
        assert_eq!(status, 202);
    }
    let (status, body) = app
        .request_json(from_client("another@example.com".into()))
        .await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (429, Some("rate_limited"))
    );
}

#[tokio::test]
async fn a_failed_delivery_is_counted_and_still_supersedes_older_codes() {
    let app = TestApp::new();
    request_code(&app, "a@example.com").await;
    let delivered = app.mailer.last_code();
    app.clock.advance(RESEND_COOLDOWN);
    app.mailer.failing.store(true, Ordering::SeqCst);
    let (status, body) = request_code(&app, "a@example.com").await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (503, Some("email_unavailable"))
    );
    app.mailer.failing.store(false, Ordering::SeqCst);
    assert_eq!(app.store.code_count(), 2);
    assert_eq!(verify(&app, "a@example.com", &delivered).await.0, 401);
    assert_eq!(request_code(&app, "a@example.com").await.0, 429);
    app.clock.advance(RESEND_COOLDOWN);
    assert_eq!(request_code(&app, "a@example.com").await.0, 202);
    let latest = app.mailer.last_code();
    assert_eq!(verify(&app, "a@example.com", &latest).await.0, 201);
}

#[tokio::test]
async fn malformed_requests_are_rejected_without_side_effects() {
    let app = TestApp::new();
    for body in [
        json!({}),
        json!({"email": 7}),
        json!({"email": "a@example.com", "extra": true}),
    ] {
        let (status, response) = app.post_json(CODES, body).await;
        assert_eq!(
            (status, response["error"]["code"].as_str()),
            (400, Some("invalid_request"))
        );
    }
    let (status, body) = request_code(&app, "not-an-email").await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (400, Some("invalid_email"))
    );
    let oversized = "a".repeat(5 * 1024);
    let response = app
        .send(
            Request::post(CODES)
                .header("content-type", "application/json")
                .body(Body::from(json!({ "email": oversized }).to_string()))
                .unwrap(),
        )
        .await;
    assert!(response.status().is_client_error());
    for code in ["12345", "abcdef", "1234567"] {
        let (status, _) = verify(&app, "a@example.com", code).await;
        assert_eq!(status, 401);
    }
    assert_eq!(app.mailer.count(), 0);
    assert_eq!(app.store.code_count(), 0);
}

#[tokio::test]
async fn sessions_require_a_well_formed_unexpired_bearer_token() {
    let app = TestApp::new();
    for header in [
        None,
        Some("Bearer"),
        Some("Basic abc"),
        Some("Bearer short"),
    ] {
        let mut request = Request::get(SESSION);
        if let Some(value) = header {
            request = request.header("authorization", value);
        }
        let (status, _) = app.request_json(request.body(Body::empty()).unwrap()).await;
        assert_eq!(status, 401);
    }

    request_code(&app, "a@example.com").await;
    let (_, body) = verify(&app, "a@example.com", &app.mailer.last_code()).await;
    let token = body["token"].as_str().unwrap().to_owned();
    app.clock.advance(SESSION_TTL);
    assert_eq!(session(&app, &token).await.0, 401);
}

#[tokio::test]
async fn storage_and_configuration_outages_return_unavailable() {
    let app = TestApp::new();
    app.store.set_unavailable(true);
    let (status, body) = request_code(&app, "a@example.com").await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (503, Some("unavailable"))
    );
    assert_eq!(app.mailer.count(), 0);

    let response = router(AppState::unconfigured())
        .oneshot(
            Request::post(CODES)
                .header("content-type", "application/json")
                .body(Body::from(json!({"email": "a@example.com"}).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), 503);
}

#[test]
fn the_resend_payload_contains_only_the_message() {
    let email = sign_in_code_email(
        &EmailAddress::parse("a@example.com").unwrap(),
        &EmailCode::parse("123456").unwrap(),
        CODE_TTL,
        CodeId::new(),
    );
    let payload = resend_payload(&email, "Dexera <auth@send.usedexera.com>");
    assert_eq!(payload["from"], "Dexera <auth@send.usedexera.com>");
    assert_eq!(payload["to"], json!(["a@example.com"]));
    assert_eq!(payload["subject"], "Your Dexera sign-in code: 123456");
    assert!(payload["text"].as_str().unwrap().contains("123456"));
    assert!(payload["html"].as_str().unwrap().contains("123456"));
    assert_eq!(payload.as_object().unwrap().len(), 5);
    assert!(payload["text"].as_str().unwrap().contains("10 minutes"));
    assert!(!format!("{email:?}").contains("123456"));
}
