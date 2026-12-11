//! Account settings: passwords set or changed by their owner (ADR 0024).

mod support;

use std::sync::atomic::Ordering;

use axum::{body::Body, http::Request};
use dexera_api::{
    AppState, Services,
    auth::{
        SESSION_TTL,
        credentials::{EmailAddress, SessionToken, Username},
        password::{AccountPassword, PasswordHash},
    },
    clock::Clock,
    config::AuthSecret,
    limits::Exact,
    router,
    store::{AccountId, AuthStore, ChangeAuthority, Login, NewSession, PasswordChange},
};
use serde_json::{Value, json};
use support::{PASSWORD, TestApp};
use tower::ServiceExt;

const PASSWORD_PATH: &str = "/v1/account/password";
const CODE_PATH: &str = "/v1/account/password/email-code";
const NEW: &str = "another strong password";

async fn change(app: &TestApp, token: &str, current: &str, new: &str) -> (u16, Value) {
    let proof = json!({ "method": "current_password", "password": current });
    let body = json!({ "proof": proof, "new_password": new });
    app.authorized_json("PUT", PASSWORD_PATH, token, Some(body))
        .await
}

async fn change_with_code(app: &TestApp, token: &str, code: &str, new: &str) -> (u16, Value) {
    let proof = json!({ "method": "email_code", "code": code });
    let body = json!({ "proof": proof, "new_password": new });
    app.authorized_json("PUT", PASSWORD_PATH, token, Some(body))
        .await
}

/// Emails the session's account a code, past the resend wait of any code before it.
async fn emailed_code(app: &TestApp, token: &str) -> String {
    app.clock.advance(Exact::ResendCode.quota().per);
    let (status, body) = app.authorized_json("POST", CODE_PATH, token, None).await;
    assert_eq!(status, 202, "{body}");
    app.mailer.last_code()
}

async fn sign_in(app: &TestApp, login: &str, password: &str) -> (u16, Value) {
    app.post_json(
        "/v1/auth/password-session",
        json!({ "login": login, "password": password }),
    )
    .await
}

async fn session(app: &TestApp, token: &str) -> (u16, Value) {
    app.authorized_json("GET", "/v1/auth/session", token, None)
        .await
}

async fn is_set(app: &TestApp, token: &str) -> Value {
    let (status, body) = app.authorized_json("GET", PASSWORD_PATH, token, None).await;
    assert_eq!(status, 200, "{body}");
    body["set"].clone()
}

fn code(body: &Value) -> &str {
    body["error"]["code"].as_str().unwrap_or_default()
}

fn wrong(code: &str) -> String {
    let last = code.chars().last().unwrap().to_digit(10).unwrap();
    format!("{}{}", &code[..5], (last + 1) % 10)
}

/// An account as sign up made it while passwords were off: a username and no password. Signed
/// in by code.
async fn without_password(app: &TestApp, name: &str) -> String {
    let email = format!("{name}@example.com");
    assert!(app.store.insert_simulated_account(
        AccountId::new(),
        &EmailAddress::parse(&email).unwrap(),
        &Username::parse(name).unwrap(),
    ));
    app.sign_in_with_code(&email).await
}

#[tokio::test]
async fn an_account_made_while_passwords_were_off_sets_one_with_a_code_only() {
    let app = TestApp::new();
    let token = without_password(&app, "maya").await;
    assert_eq!(is_set(&app, &token).await, false);
    // A session alone is no proof: without a password to match, it takes a code.
    let (status, body) = change(&app, &token, "any password", NEW).await;
    assert_eq!((status, code(&body)), (403, "email_code_required"));
    assert_eq!(
        error_of(sign_in(&app, "maya", NEW).await),
        (401, "invalid_credentials".into())
    );

    let emailed = emailed_code(&app, &token).await;
    let sent = app.mailer.sent.lock().unwrap().last().unwrap().clone();
    assert_eq!(sent.to, EmailAddress::parse("maya@example.com").unwrap());
    assert!(
        sent.subject
            .starts_with("Your Dexera code to set a password")
    );
    // The same rules as sign up, before the code is checked: a refusal leaves it usable.
    for new in ["short", "line\nbreak in it", &"a".repeat(129)] {
        let (status, body) = change_with_code(&app, &token, &emailed, new).await;
        assert_eq!((status, code(&body)), (400, "invalid_password"));
    }
    let (status, body) = change_with_code(&app, &token, &wrong(&emailed), NEW).await;
    assert_eq!((status, code(&body)), (403, "invalid_code"));
    let (status, body) = change_with_code(&app, &token, &emailed, NEW).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["account"]["username"], "maya");
    let fresh = body["token"].as_str().unwrap();
    assert_eq!(session(&app, &token).await.0, 401);
    assert_eq!(is_set(&app, fresh).await, true);
    assert_eq!(sign_in(&app, "maya", NEW).await.0, 201);
    assert_eq!(sign_in(&app, "maya@example.com", NEW).await.0, 201);
    // The code was spent with the change.
    let (status, body) = change_with_code(&app, fresh, &emailed, "a third password").await;
    assert_eq!((status, code(&body)), (403, "invalid_code"));
}

#[tokio::test]
async fn the_current_password_changes_it_and_replaces_every_session() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    let (_, other) = sign_in(&app, "alice", PASSWORD).await;
    let other = other["token"].as_str().unwrap().to_owned();
    assert_eq!(is_set(&app, &alice).await, true);

    for (current, new, expected) in [
        ("wrong password", NEW, (403, "wrong_current_password")),
        ("", NEW, (403, "wrong_current_password")),
        (PASSWORD, PASSWORD, (400, "password_unchanged")),
        (PASSWORD, "short", (400, "invalid_password")),
    ] {
        let (status, body) = change(&app, &alice, current, new).await;
        assert_eq!((status, code(&body)), expected);
    }
    // Bob's session proves nothing about Alice's account.
    assert_eq!(change(&app, &bob, PASSWORD, NEW).await.0, 200);
    assert_eq!(sign_in(&app, "alice", PASSWORD).await.0, 201);

    let (status, body) = change(&app, &alice, PASSWORD, NEW).await;
    assert_eq!(status, 200, "{body}");
    let fresh = body["token"].as_str().unwrap();
    assert_eq!(body["account"]["email"], "alice@example.com");
    assert_eq!(body["account_created"], false);
    for ended in [&alice, &other] {
        assert_eq!(session(&app, ended).await.0, 401);
    }
    assert_eq!(session(&app, fresh).await.0, 200);
    for (login, password, status) in [("alice", PASSWORD, 401), ("alice", NEW, 201)] {
        assert_eq!(sign_in(&app, login, password).await.0, status);
    }
}

#[tokio::test]
async fn an_emailed_code_replaces_a_forgotten_password() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    let emailed = emailed_code(&app, &alice).await;
    // A code proves only its own address's account.
    let (status, body) = change_with_code(&app, &bob, &emailed, NEW).await;
    assert_eq!((status, code(&body)), (403, "invalid_code"));
    assert_eq!(change_with_code(&app, &alice, &emailed, NEW).await.0, 200);
    assert_eq!(sign_in(&app, "alice", NEW).await.0, 201);
    assert_eq!(sign_in(&app, "bobby", PASSWORD).await.0, 201);
}

#[tokio::test]
async fn a_code_takes_five_guesses_then_a_new_one() {
    let app = TestApp::new();
    let token = without_password(&app, "maya").await;
    let emailed = emailed_code(&app, &token).await;
    for _ in 0..5 {
        let (status, body) = change_with_code(&app, &token, &wrong(&emailed), NEW).await;
        assert_eq!((status, code(&body)), (403, "invalid_code"));
    }
    let (status, body) = change_with_code(&app, &token, &emailed, NEW).await;
    assert_eq!((status, code(&body)), (429, "too_many_attempts"));
    let emailed = emailed_code(&app, &token).await;
    assert_eq!(change_with_code(&app, &token, &emailed, NEW).await.0, 200);
}

#[tokio::test]
async fn attempts_are_limited_per_account_and_apart_from_sign_in() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    // A stranger failing to sign in does not block the owner's settings.
    for _ in 0..=Exact::PasswordLogin.quota().max {
        sign_in(&app, "alice", "wrong password").await;
    }
    assert_eq!(sign_in(&app, "alice", PASSWORD).await.0, 429);
    for _ in 0..Exact::ChangePassword.quota().max {
        assert_eq!(change(&app, &token, "wrong password", NEW).await.0, 403);
    }
    let (status, body) = change(&app, &token, PASSWORD, NEW).await;
    assert_eq!((status, code(&body)), (429, "rate_limited"));
    assert_eq!(
        body["error"]["message"],
        "Too many tries to change your password."
    );
    assert!(body["error"]["retry_after_seconds"].as_u64().unwrap() > 0);
    // A malformed new password is refused before it counts.
    app.clock.advance(Exact::ChangePassword.quota().per);
    for _ in 0..=Exact::ChangePassword.quota().max {
        assert_eq!(change(&app, &token, PASSWORD, "short").await.0, 400);
    }
    assert_eq!(change(&app, &token, PASSWORD, NEW).await.0, 200);
}

#[tokio::test]
async fn settings_need_a_live_session_and_a_well_formed_body() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    let stranger = "A".repeat(43);
    assert_eq!(
        app.authorized_json("GET", PASSWORD_PATH, &stranger, None)
            .await
            .0,
        401
    );
    assert_eq!(
        app.authorized_json("POST", CODE_PATH, &stranger, None)
            .await
            .0,
        401
    );
    assert_eq!(change(&app, &stranger, PASSWORD, NEW).await.0, 401);
    // The route never takes whose account it is.
    for body in [
        json!({ "new_password": NEW }),
        json!({ "proof": { "method": "none" }, "new_password": NEW }),
        json!({ "proof": { "method": "current_password", "password": PASSWORD },
                "new_password": NEW, "email": "bobby@example.com" }),
    ] {
        let (status, _) = app
            .authorized_json("PUT", PASSWORD_PATH, &token, Some(body))
            .await;
        assert_eq!(status, 400);
    }
    app.clock.advance(SESSION_TTL);
    assert_eq!(change(&app, &token, PASSWORD, NEW).await.0, 401);
}

#[tokio::test]
async fn a_change_races_safely_with_other_changes_and_sign_ins() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    let login = Login::Email(EmailAddress::parse("alice@example.com").unwrap());
    let (account, old) = app.store.password_account(&login).await.unwrap().unwrap();
    let old = old.unwrap();
    let new_session = || NewSession {
        token: SessionToken::generate().unwrap().digest(),
        account: account.id,
        created_at: app.clock.now(),
        expires_at: app.clock.now() + SESSION_TTL,
    };
    let change = |expected: &PasswordHash, session: &str| PasswordChange {
        authority: ChangeAuthority::Session {
            session: SessionToken::parse(session).unwrap().digest(),
            code: None,
        },
        expected: Some(expected.clone()),
        hash: PasswordHash::new(&AccountPassword::parse(NEW).unwrap()).unwrap(),
        replacement: new_session(),
    };
    app.clock.advance(Exact::ResendCode.quota().per);
    let other = app.sign_in_with_code("alice@example.com").await;
    let winner = change(&old, &token);
    assert!(app.store.change_password(&winner).await.unwrap());
    // The loser's session ended, and so did the hash it expected.
    assert!(
        !app.store
            .change_password(&change(&old, &other))
            .await
            .unwrap()
    );
    let stale = PasswordChange {
        authority: ChangeAuthority::Session {
            session: winner.replacement.token.clone(),
            code: None,
        },
        ..change(&old, &token)
    };
    assert!(!app.store.change_password(&stale).await.unwrap());
    // Nor can a sign in that checked the old hash just before start a session after.
    assert!(
        !app.store
            .insert_password_session(&new_session(), &old)
            .await
            .unwrap()
    );
    assert!(
        app.store
            .insert_password_session(&new_session(), &winner.hash)
            .await
            .unwrap()
    );
    assert_eq!(app.store.session_count(), 2);
}

#[tokio::test]
async fn outages_change_nothing_and_say_so() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    app.clock.advance(Exact::ResendCode.quota().per);
    app.mailer.failing.store(true, Ordering::SeqCst);
    let (status, body) = app.authorized_json("POST", CODE_PATH, &token, None).await;
    assert_eq!((status, code(&body)), (503, "email_unavailable"));
    app.mailer.failing.store(false, Ordering::SeqCst);
    app.store.set_unavailable(true);
    for (status, body) in [
        change(&app, &token, PASSWORD, NEW).await,
        app.authorized_json("GET", PASSWORD_PATH, &token, None)
            .await,
        app.authorized_json("POST", CODE_PATH, &token, None).await,
    ] {
        assert_eq!((status, code(&body)), (503, "unavailable"));
        assert_eq!(
            body["error"]["message"],
            "Account settings are unavailable right now. Try again later."
        );
    }
    app.store.set_unavailable(false);
    assert_eq!(sign_in(&app, "alice", PASSWORD).await.0, 201);
}

#[tokio::test]
async fn with_passwords_off_settings_refuse_before_anything_is_counted_or_sent() {
    let app = TestApp::new();
    let off = router(AppState::ready(Services {
        store: app.store.clone(),
        mailer: app.mailer.clone(),
        clock: app.clock.clone(),
        secret: AuthSecret::parse(Some("test-secret-test-secret-test-secret")).unwrap(),
        passwords: false,
    }));
    let token = without_password(&app, "maya").await;
    let mails = app.mailer.count();
    let attempts = app.store.password_attempt_count();
    let body =
        json!({ "proof": { "method": "email_code", "code": "123456" }, "new_password": NEW });
    for (method, path, body) in [
        ("GET", PASSWORD_PATH, None),
        ("POST", CODE_PATH, None),
        ("PUT", PASSWORD_PATH, Some(body)),
    ] {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header("authorization", format!("Bearer {token}"))
            .header("content-type", "application/json")
            .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
            .unwrap();
        let response = off.clone().oneshot(request).await.unwrap();
        let status = response.status().as_u16();
        let body = support::body_json(response).await;
        assert_eq!(
            (status, code(&body)),
            (403, "passwords_off"),
            "{method} {path}"
        );
    }
    assert_eq!(app.mailer.count(), mails);
    assert_eq!(app.store.password_attempt_count(), attempts);
}

fn error_of((status, body): (u16, Value)) -> (u16, String) {
    (status, code(&body).to_owned())
}
