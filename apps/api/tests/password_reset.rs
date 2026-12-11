//! Resetting a forgotten password while signed out, with an emailed code (ADR 0024).

mod support;

use axum::{body::Body, http::Request};
use dexera_api::{
    AppState, Services,
    auth::{
        SESSION_TTL,
        credentials::{EmailAddress, SessionToken},
        password::{AccountPassword, PasswordHash},
    },
    clock::Clock,
    config::AuthSecret,
    limits::Exact,
    router,
    store::{AuthStore, Login, NewSession, PasswordChange},
};
use serde_json::{Value, json};
use support::{PASSWORD, TestApp};
use tower::ServiceExt;

const CODE_PATH: &str = "/v1/auth/email-codes";
const RESET_PATH: &str = "/v1/auth/password-reset";
const NEW: &str = "another strong password";

/// Emails the address a reset code, past the resend wait of any code before it.
async fn reset_code(app: &TestApp, email: &str) -> String {
    app.clock.advance(Exact::ResendCode.quota().per);
    let (status, body) = app
        .post_json(
            CODE_PATH,
            json!({ "email": email, "purpose": "reset_password" }),
        )
        .await;
    assert_eq!(status, 202, "{body}");
    app.mailer.last_code()
}

async fn reset(app: &TestApp, email: &str, code: &str, new: &str) -> (u16, Value) {
    app.post_json(
        RESET_PATH,
        json!({ "email": email, "code": code, "new_password": new }),
    )
    .await
}

async fn sign_in(app: &TestApp, login: &str, password: &str) -> (u16, Value) {
    app.post_json(
        "/v1/auth/password-session",
        json!({ "login": login, "password": password }),
    )
    .await
}

async fn session(app: &TestApp, token: &str) -> u16 {
    app.authorized_json("GET", "/v1/auth/session", token, None)
        .await
        .0
}

fn code(body: &Value) -> &str {
    body["error"]["code"].as_str().unwrap_or_default()
}

fn wrong(code: &str) -> String {
    let last = code.chars().last().unwrap().to_digit(10).unwrap();
    format!("{}{}", &code[..5], (last + 1) % 10)
}

#[tokio::test]
async fn a_code_resets_a_forgotten_password_and_ends_every_session() {
    let app = TestApp::new();
    let first = app.sign_up("alice@example.com").await;
    let (_, other) = sign_in(&app, "alice", PASSWORD).await;
    let other = other["token"].as_str().unwrap().to_owned();
    let emailed = reset_code(&app, "alice@example.com").await;
    let sent = app.mailer.sent.lock().unwrap().last().unwrap().clone();
    assert!(
        sent.subject
            .starts_with("Your Dexera code to reset your password")
    );
    // The same rules as sign up, before the code is checked: a refusal leaves it usable.
    for new in ["short", "line\nbreak in it", &"a".repeat(129)] {
        let (status, body) = reset(&app, "alice@example.com", &emailed, new).await;
        assert_eq!((status, code(&body)), (400, "invalid_password"));
    }
    let (status, body) = reset(&app, "alice@example.com", &wrong(&emailed), NEW).await;
    assert_eq!((status, code(&body)), (401, "invalid_code"));
    // A code proves only its own address.
    let (status, body) = reset(&app, "bobby@example.com", &emailed, NEW).await;
    assert_eq!((status, code(&body)), (401, "invalid_code"));

    let (status, body) = reset(&app, "alice@example.com", &emailed, NEW).await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["account"]["username"], "alice");
    assert_eq!(body["account_created"], false);
    let fresh = body["token"].as_str().unwrap();
    for ended in [&first, &other] {
        assert_eq!(session(&app, ended).await, 401);
    }
    assert_eq!(session(&app, fresh).await, 200);
    assert_eq!(sign_in(&app, "alice", PASSWORD).await.0, 401);
    assert_eq!(sign_in(&app, "alice", NEW).await.0, 201);
    // The code was spent with the reset.
    let (status, body) = reset(&app, "alice@example.com", &emailed, "a third password").await;
    assert_eq!((status, code(&body)), (401, "invalid_code"));
}

#[tokio::test]
async fn a_reset_code_signs_in_as_any_code_does_and_reveals_nothing_beforehand() {
    let app = TestApp::new();
    let mails = app.mailer.count();
    // An address without an account gets a code just as one with an account does.
    let emailed = reset_code(&app, "nobody@example.com").await;
    assert_eq!(app.mailer.count(), mails + 1);
    let (status, body) = reset(&app, "nobody@example.com", &emailed, NEW).await;
    assert_eq!((status, code(&body)), (404, "no_account"));
    // A reset names no username: it creates nothing.
    let (status, body) = app
        .post_json(
            CODE_PATH,
            json!({ "email": "nobody@example.com", "username": "nobody", "purpose": "reset_password" }),
        )
        .await;
    assert_eq!((status, code(&body)), (400, "invalid_request"));
    let (status, _) = app
        .post_json(
            CODE_PATH,
            json!({ "email": "nobody@example.com", "purpose": "other" }),
        )
        .await;
    assert_eq!(status, 400);
}

#[tokio::test]
async fn a_code_takes_five_guesses_then_a_new_one() {
    let app = TestApp::new();
    app.sign_up("alice@example.com").await;
    let emailed = reset_code(&app, "alice@example.com").await;
    for _ in 0..5 {
        let (status, _) = reset(&app, "alice@example.com", &wrong(&emailed), NEW).await;
        assert_eq!(status, 401);
    }
    let (status, body) = reset(&app, "alice@example.com", &emailed, NEW).await;
    assert_eq!((status, code(&body)), (429, "too_many_attempts"));
    let emailed = reset_code(&app, "alice@example.com").await;
    assert_eq!(reset(&app, "alice@example.com", &emailed, NEW).await.0, 201);
}

#[tokio::test]
async fn a_change_without_a_session_needs_a_code() {
    let app = TestApp::new();
    app.sign_up("alice@example.com").await;
    let login = Login::Email(EmailAddress::parse("alice@example.com").unwrap());
    let (account, old) = app.store.password_account(&login).await.unwrap().unwrap();
    let change = PasswordChange {
        session: None,
        expected: old,
        hash: PasswordHash::new(&AccountPassword::parse(NEW).unwrap()).unwrap(),
        code: None,
        replacement: NewSession {
            token: SessionToken::generate().unwrap().digest(),
            account: account.id,
            created_at: app.clock.now(),
            expires_at: app.clock.now() + SESSION_TTL,
        },
    };
    assert!(!app.store.change_password(&change).await.unwrap());
    assert_eq!(sign_in(&app, "alice", PASSWORD).await.0, 201);
}

#[tokio::test]
async fn with_passwords_off_a_reset_is_refused_before_anything_is_sent() {
    let app = TestApp::new();
    let off = router(AppState::ready(Services {
        store: app.store.clone(),
        mailer: app.mailer.clone(),
        clock: app.clock.clone(),
        secret: AuthSecret::parse(Some("test-secret-test-secret-test-secret")).unwrap(),
        passwords: false,
    }));
    let mails = app.mailer.count();
    for (path, body) in [
        (
            CODE_PATH,
            json!({ "email": "alice@example.com", "purpose": "reset_password" }),
        ),
        (
            RESET_PATH,
            json!({ "email": "alice@example.com", "code": "123456", "new_password": NEW }),
        ),
    ] {
        let request = Request::builder()
            .method("POST")
            .uri(path)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let response = off.clone().oneshot(request).await.unwrap();
        let status = response.status().as_u16();
        let body = support::body_json(response).await;
        assert_eq!((status, code(&body)), (403, "passwords_off"), "{path}");
    }
    assert_eq!(app.mailer.count(), mails);
}
