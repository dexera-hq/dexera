mod support;

use std::sync::atomic::Ordering;

use axum::{body::Body, http::Request};
use dexera_api::{
    AppState, Services,
    auth::{
        CLIENT_HEADER, CODE_TTL, MAX_CODE_ATTEMPTS, SESSION_TTL,
        credentials::{EmailAddress, EmailCode, SessionToken},
    },
    config::AuthSecret,
    limits::Exact,
    mail::{resend_payload, sign_in_code_email},
    router,
    store::CodeId,
};
use serde_json::{Value, json};
use support::{PASSWORD, START, TestApp};
use tower::ServiceExt;

const CODES: &str = "/v1/auth/email-codes";
const SESSION: &str = "/v1/auth/session";
const ACCOUNTS: &str = "/v1/auth/accounts";
const PASSWORD_SESSION: &str = "/v1/auth/password-session";

/// An account that exists before the test signs in. Code checks do not depend on how it was
/// made, so it is stored directly.
fn existing(app: &TestApp, email: &str) {
    app.store
        .insert_account_without_username(&EmailAddress::parse(email).unwrap());
}

async fn password_sign_in(app: &TestApp, login: &str, password: &str) -> (u16, Value) {
    app.post_json(
        PASSWORD_SESSION,
        json!({ "login": login, "password": password }),
    )
    .await
}

fn error(response: &(u16, Value)) -> (u16, Option<&str>) {
    (response.0, response.1["error"]["code"].as_str())
}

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
async fn a_code_signs_in_an_existing_account_and_the_session_can_be_ended() {
    let app = TestApp::new();
    existing(&app, "person@example.com");
    let (status, body) = request_code(&app, "  Person@Example.COM ").await;
    assert_eq!(status, 202);
    assert_eq!(
        body,
        json!({
            "expires_in_seconds": CODE_TTL.as_secs(),
            "resend_after_seconds": Exact::ResendCode.quota().per.as_secs()
        })
    );
    let sent = app.mailer.sent.lock().unwrap()[0].clone();
    assert_eq!(sent.to.as_str(), "person@example.com");
    assert!(sent.text.contains(&app.mailer.last_code()));

    let (status, body) = verify(&app, "person@example.com", &app.mailer.last_code()).await;
    assert_eq!(status, 201);
    assert_eq!(
        body["account"],
        json!({"email": "person@example.com", "role": "member"})
    );
    assert_eq!(body["account_created"], false);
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
async fn a_code_never_creates_an_account() {
    let app = TestApp::new();
    // Requesting a code does not tell whether the address has an account.
    assert_eq!(request_code(&app, "new@example.com").await.0, 202);
    let code = app.mailer.last_code();
    assert_eq!(
        error(&verify(&app, "new@example.com", &wrong(&code)).await),
        (401, Some("invalid_code"))
    );
    // Only the right code learns there is none, and it is used up.
    assert_eq!(
        error(&verify(&app, "new@example.com", &code).await),
        (404, Some("no_account"))
    );
    assert_eq!(verify(&app, "new@example.com", &code).await.0, 401);
    assert_eq!(app.store.session_count(), 0);
}

#[tokio::test]
async fn codes_are_single_use_bound_to_the_address_and_expire() {
    let app = TestApp::new();
    existing(&app, "a@example.com");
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

    app.clock.advance(Exact::ResendCode.quota().per);
    request_code(&app, "a@example.com").await;
    let code = app.mailer.last_code();
    app.clock.advance(CODE_TTL);
    let (status, _) = verify(&app, "a@example.com", &code).await;
    assert_eq!(status, 401);
}

#[tokio::test]
async fn a_new_code_replaces_the_previous_one() {
    let app = TestApp::new();
    existing(&app, "a@example.com");
    request_code(&app, "a@example.com").await;
    let first = app.mailer.last_code();
    app.clock.advance(Exact::ResendCode.quota().per);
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
    let cooldown = Exact::ResendCode.quota().per.as_secs();
    assert_eq!(response.headers()["retry-after"], cooldown.to_string());
    let body = support::body_json(response).await;
    assert_eq!(body["error"]["code"], "rate_limited");
    assert_eq!(body["error"]["retry_after_seconds"], cooldown);

    for _ in 1..Exact::EmailCode.quota().max {
        app.clock.advance(Exact::ResendCode.quota().per);
        assert_eq!(request_code(&app, "a@example.com").await.0, 202);
    }
    app.clock.advance(Exact::ResendCode.quota().per);
    let (status, body) = request_code(&app, "a@example.com").await;
    assert_eq!(status, 429);
    let elapsed = cooldown * u64::from(Exact::EmailCode.quota().max);
    assert_eq!(
        body["error"]["retry_after_seconds"],
        Exact::EmailCode.quota().per.as_secs() - elapsed
    );
    assert_eq!(app.mailer.count(), Exact::EmailCode.quota().max as usize);

    let from_client = |email: String| {
        Request::post(CODES)
            .header("content-type", "application/json")
            .header(CLIENT_HEADER, "198.51.100.7")
            .body(Body::from(json!({ "email": email }).to_string()))
            .unwrap()
    };
    for index in 0..Exact::EmailCodeClient.quota().max {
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
    existing(&app, "a@example.com");
    request_code(&app, "a@example.com").await;
    let delivered = app.mailer.last_code();
    app.clock.advance(Exact::ResendCode.quota().per);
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
    app.clock.advance(Exact::ResendCode.quota().per);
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

    let token = app.sign_up("a@example.com").await;
    assert_eq!(session(&app, &token).await.0, 200);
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

#[tokio::test]
async fn sign_up_creates_an_account_with_a_unique_username_and_password() {
    let app = TestApp::new();
    let (status, body) = app
        .register(" Maya@Example.com ", " Maya_Chen ", PASSWORD)
        .await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(
        body["account"],
        json!({ "email": "maya@example.com", "role": "member", "username": "Maya_Chen" })
    );
    assert_eq!(body["account_created"], true);
    let token = body["token"].as_str().unwrap();
    assert_eq!(
        session(&app, token).await.1["account"]["username"],
        "Maya_Chen"
    );

    // The username, ignoring case, or the address signs in with the password.
    for login in ["maya_chen", "MAYA_CHEN", "maya@example.com"] {
        let (status, body) = password_sign_in(&app, login, PASSWORD).await;
        assert_eq!(status, 201, "{login}: {body}");
        assert_eq!(body["account"]["username"], "Maya_Chen");
        assert_eq!(body["account_created"], false);
    }
    // And an email code still signs in.
    app.clock.advance(Exact::ResendCode.quota().per);
    app.sign_in_with_code("maya@example.com").await;

    // Usernames are unique ignoring case, and names that could pass for Dexera are refused,
    // before any email is sent.
    let sent = app.mailer.count();
    for taken in ["maya_CHEN", "Dexera", "support"] {
        assert_eq!(
            error(&app.register("leo@example.com", taken, PASSWORD).await),
            (409, Some("username_taken")),
            "{taken}"
        );
    }
    for invalid in ["no spaces", "ab", "dots.not.allowed"] {
        assert_eq!(
            error(&app.register("leo@example.com", invalid, PASSWORD).await),
            (400, Some("invalid_username")),
            "{invalid}"
        );
    }
    assert_eq!(app.mailer.count(), sent);
}

#[tokio::test]
async fn sign_up_checks_everything_before_spending_the_code() {
    let app = TestApp::new();
    app.post_json(
        CODES,
        json!({ "email": "leo@example.com", "username": "leo" }),
    )
    .await;
    let code = app.mailer.last_code();
    let attempt = |username: &str, password: &str| {
        app.post_json(
            ACCOUNTS,
            json!({
                "email": "leo@example.com",
                "code": code,
                "username": username,
                "password": password,
            }),
        )
    };
    assert_eq!(
        error(&attempt("leo", "short").await),
        (400, Some("invalid_password"))
    );
    assert_eq!(
        error(&attempt("leo", &"x".repeat(129)).await),
        (400, Some("invalid_password"))
    );
    // Someone else took the name meanwhile: refused, and the code still works.
    app.sign_up("leo@example.org").await;
    assert_eq!(
        error(&attempt("leo", PASSWORD).await),
        (409, Some("username_taken"))
    );
    let (status, body) = attempt("leo_park", PASSWORD).await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["account"]["username"], "leo_park");
    // The code is used up now.
    assert_eq!(
        error(&attempt("leo_park2", PASSWORD).await),
        (401, Some("invalid_code"))
    );
    let (status, _) = app
        .post_json(
            ACCOUNTS,
            json!({ "email": "leo@example.com", "code": code, "username": "x" }),
        )
        .await;
    assert_eq!(status, 400);
}

#[tokio::test]
async fn sign_up_with_an_address_that_has_an_account() {
    let app = TestApp::new();
    app.sign_up("ada@example.com").await;
    app.clock.advance(Exact::ResendCode.quota().per);
    // Only someone with the code learns the address already has an account.
    assert_eq!(
        error(&app.register("ada@example.com", "ada_two", PASSWORD).await),
        (409, Some("account_exists"))
    );
    // The refusal leaves the code unspent, so it signs them in instead.
    let (status, body) = verify(&app, "ada@example.com", &app.mailer.last_code()).await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["account"]["username"], "ada");

    // An account made before usernames existed gets the username and password instead.
    existing(&app, "early@example.com");
    let (status, body) = app.register("early@example.com", "early", PASSWORD).await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["account_created"], false);
    assert_eq!(body["account"]["username"], "early");
    assert_eq!(password_sign_in(&app, "early", PASSWORD).await.0, 201);
}

#[tokio::test]
async fn wrong_passwords_and_unknown_names_are_refused_alike() {
    let app = TestApp::new();
    app.sign_up("ada@example.com").await;
    existing(&app, "early@example.com");
    let refused = (401, Some("invalid_credentials"));
    let wrong_password = password_sign_in(&app, "ada", "wrong password").await;
    assert_eq!(error(&wrong_password), refused);
    let unknown = password_sign_in(&app, "nobody", PASSWORD).await;
    assert_eq!(unknown, wrong_password);
    // An account without a password, a malformed name and a malformed password.
    for (login, password) in [
        ("early@example.com", PASSWORD),
        ("not a name", PASSWORD),
        ("ada", "short"),
    ] {
        assert_eq!(
            error(&password_sign_in(&app, login, password).await),
            refused
        );
    }
    let (status, _) = app
        .post_json(PASSWORD_SESSION, json!({ "login": "ada" }))
        .await;
    assert_eq!(status, 400);
    assert_eq!(app.store.password_attempt_count(), 3);
}

#[tokio::test]
async fn password_attempts_are_limited_per_name_and_per_client() {
    let app = TestApp::new();
    app.sign_up("ada@example.com").await;
    for _ in 0..Exact::PasswordLogin.quota().max {
        assert_eq!(password_sign_in(&app, "ada", "wrong password").await.0, 401);
    }
    // Every attempt counts, so even the right password waits; so does the same name in capitals.
    for login in ["ada", "ADA"] {
        let (status, body) = password_sign_in(&app, login, PASSWORD).await;
        assert_eq!(status, 429);
        assert_eq!(body["error"]["code"], "rate_limited");
        assert_eq!(
            body["error"]["retry_after_seconds"],
            Exact::PasswordLogin.quota().per.as_secs()
        );
    }
    // The address is counted on its own, and the window passes.
    assert_eq!(
        password_sign_in(&app, "ada@example.com", PASSWORD).await.0,
        201
    );
    app.clock.advance(Exact::PasswordLogin.quota().per);
    assert_eq!(password_sign_in(&app, "ada", PASSWORD).await.0, 201);

    let from_client = |login: String| {
        Request::post(PASSWORD_SESSION)
            .header("content-type", "application/json")
            .header(CLIENT_HEADER, "198.51.100.7")
            .body(Body::from(
                json!({ "login": login, "password": "wrong password" }).to_string(),
            ))
            .unwrap()
    };
    for index in 0..Exact::PasswordClient.quota().max {
        let (status, _) = app.request_json(from_client(format!("guess{index}"))).await;
        assert_eq!(status, 401);
    }
    let (status, _) = app.request_json(from_client("another".into())).await;
    assert_eq!(status, 429);
}

/// The app as the Worker runs it while `PASSWORDS_ENABLED` is false.
fn without_passwords(app: &TestApp) -> axum::Router {
    router(AppState::ready(Services {
        store: app.store.clone(),
        mailer: app.mailer.clone(),
        clock: app.clock.clone(),
        secret: AuthSecret::parse(Some("test-secret-test-secret-test-secret")).unwrap(),
        passwords: false,
    }))
}

async fn post(router: &axum::Router, path: &str, body: Value) -> (u16, Value) {
    let response = router
        .clone()
        .oneshot(
            Request::post(path)
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status().as_u16();
    (status, support::body_json(response).await)
}

#[tokio::test]
async fn with_passwords_off_sign_up_takes_only_a_username_and_a_code() {
    let app = TestApp::new();
    let off = without_passwords(&app);
    request_code(&app, "maya@example.com").await;
    let code = app.mailer.last_code();
    let mut body = json!({
        "email": "maya@example.com", "code": code, "username": "maya", "password": PASSWORD,
    });
    // An old page still sending a password is told, and spends no attempt of the code.
    for _ in 0..=MAX_CODE_ATTEMPTS {
        assert_eq!(
            error(&post(&off, ACCOUNTS, body.clone()).await),
            (403, Some("passwords_off"))
        );
    }
    body.as_object_mut().unwrap().remove("password");
    let (status, created) = post(&off, ACCOUNTS, body.clone()).await;
    assert_eq!(status, 201, "{created}");
    assert_eq!(created["account"]["username"], "maya");
    assert_eq!(created["account_created"], true);
    assert_eq!(
        error(&post(&off, ACCOUNTS, body).await),
        (409, Some("username_taken"))
    );
    // It signs in by code, and with passwords back on it has none that could match.
    app.clock.advance(Exact::ResendCode.quota().per);
    app.sign_in_with_code("maya@example.com").await;
    assert_eq!(
        error(&password_sign_in(&app, "maya", PASSWORD).await),
        (401, Some("invalid_credentials"))
    );
}

#[tokio::test]
async fn with_passwords_off_password_sign_in_is_refused_and_hashes_are_kept() {
    let app = TestApp::new();
    let off = without_passwords(&app);
    app.sign_up("ada@example.com").await;
    let sessions = app.store.session_count();
    for (login, password) in [
        ("ada", PASSWORD),
        ("ada", "wrong password"),
        ("nobody", PASSWORD),
    ] {
        assert_eq!(
            error(
                &post(
                    &off,
                    PASSWORD_SESSION,
                    json!({ "login": login, "password": password })
                )
                .await
            ),
            (403, Some("passwords_off"))
        );
    }
    // Refused before an attempt was counted.
    assert_eq!(app.store.password_attempt_count(), 0);
    assert_eq!(app.store.session_count(), sessions);
    // An account with a password signs in by code, and keeps the password for later.
    app.clock.advance(Exact::ResendCode.quota().per);
    app.sign_in_with_code("ada@example.com").await;
    assert_eq!(password_sign_in(&app, "ada", PASSWORD).await.0, 201);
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
