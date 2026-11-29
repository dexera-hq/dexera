//! Account settings: usernames and passwords changed by their owner (ADR 0012).

mod support;

use dexera_api::{
    auth::{
        MAX_PASSWORD_ATTEMPTS_PER_CLIENT, MAX_PASSWORD_ATTEMPTS_PER_LOGIN, PASSWORD_WINDOW,
        SESSION_TTL,
        account_username::{MAX_USERNAME_CHANGES, USERNAME_WINDOW},
        credentials::{EmailAddress, SessionToken},
        password::{AccountPassword, PasswordHash},
    },
    clock::Clock,
    store::{AuthStore, Login, NewSession, PasswordChange},
};
use serde_json::{Value, json};
use support::{PASSWORD, TestApp};

const USERNAME_PATH: &str = "/v1/account/username";
const PASSWORD_PATH: &str = "/v1/account/password";
const CODE_PATH: &str = "/v1/account/password/email-code";
const NEW: &str = "another strong password";

async fn put(app: &TestApp, path: &str, token: &str, body: Value) -> (u16, Value) {
    app.authorized_json("PUT", path, token, Some(body)).await
}

async fn rename(app: &TestApp, token: &str, username: &str) -> (u16, Value) {
    put(app, USERNAME_PATH, token, json!({ "username": username })).await
}

async fn change(app: &TestApp, token: &str, current: &str, new: &str) -> (u16, Value) {
    let proof = json!({ "method": "current_password", "password": current });
    put(
        app,
        PASSWORD_PATH,
        token,
        json!({ "proof": proof, "new_password": new }),
    )
    .await
}

async fn change_with_code(app: &TestApp, token: &str, code: &str, new: &str) -> (u16, Value) {
    let proof = json!({ "method": "email_code", "code": code });
    put(
        app,
        PASSWORD_PATH,
        token,
        json!({ "proof": proof, "new_password": new }),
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

async fn session(app: &TestApp, token: &str) -> (u16, Value) {
    app.authorized_json("GET", "/v1/auth/session", token, None)
        .await
}

fn code(body: &Value) -> &str {
    body["error"]["code"].as_str().unwrap_or_default()
}

fn wrong_code(real: &str) -> &'static str {
    if real == "000000" { "000001" } else { "000000" }
}

#[tokio::test]
async fn account_changes_need_a_live_session_and_a_well_formed_body() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    for (method, path) in [
        ("PUT", USERNAME_PATH),
        ("GET", PASSWORD_PATH),
        ("PUT", PASSWORD_PATH),
        ("POST", CODE_PATH),
    ] {
        let (status, body) = app
            .authorized_json(method, path, &"A".repeat(43), Some(json!({})))
            .await;
        assert_eq!((status, code(&body)), (401, "unauthenticated"), "{path}");
    }
    // Neither route takes whose account it is.
    for body in [
        json!({ "username": "mine_now", "account": "bobby" }),
        json!({ "username": "x" }),
        json!({}),
    ] {
        assert_eq!(put(&app, USERNAME_PATH, &token, body).await.0, 400);
    }
    for body in [
        json!({ "new_password": NEW }),
        json!({ "proof": { "method": "none" }, "new_password": NEW }),
        json!({ "proof": { "method": "current_password", "password": PASSWORD },
                "new_password": NEW, "email": "bobby@example.com" }),
    ] {
        assert_eq!(put(&app, PASSWORD_PATH, &token, body).await.0, 400);
    }
    app.clock.advance(SESSION_TTL);
    assert_eq!(rename(&app, &token, "too_late").await.0, 401);
    assert_eq!(change(&app, &token, PASSWORD, NEW).await.0, 401);
}

#[tokio::test]
async fn a_username_changes_only_for_its_owner_and_stays_unique() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    for taken in ["BOBBY", "support", "Dexera"] {
        let (status, body) = rename(&app, &alice, taken).await;
        assert_eq!((status, code(&body)), (409, "username_taken"), "{taken}");
    }
    let (status, body) = rename(&app, &alice, " Alice_New ").await;
    assert_eq!(status, 200);
    assert_eq!(body["username"], "Alice_New");
    assert_eq!(body["email"], "alice@example.com");
    assert_eq!(session(&app, &bob).await.1["account"]["username"], "bobby");
    // Only the case changes: the name is the account's own.
    assert_eq!(rename(&app, &alice, "ALICE_new").await.0, 200);
    assert_eq!(
        session(&app, &alice).await.1["account"]["username"],
        "ALICE_new"
    );
    for (login, status) in [("alice", 401), ("alice_new", 201), ("bobby", 201)] {
        assert_eq!(sign_in(&app, login, PASSWORD).await.0, status, "{login}");
    }
    // The old name is free.
    assert_eq!(rename(&app, &bob, "alice").await.0, 200);
}

#[tokio::test]
async fn one_of_two_claims_on_a_name_wins() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    let (one, two) = tokio::join!(
        rename(&app, &alice, "shared_name"),
        rename(&app, &bob, "SHARED_NAME")
    );
    let mut statuses = [one.0, two.0];
    statuses.sort_unstable();
    assert_eq!(statuses, [200, 409]);
}

#[tokio::test]
async fn username_changes_are_limited_per_account() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    for index in 0..MAX_USERNAME_CHANGES {
        assert_eq!(rename(&app, &alice, &format!("name_{index}")).await.0, 200);
        // Neither a taken name nor the current one counts.
        assert_eq!(rename(&app, &alice, "bobby").await.0, 409);
        assert_eq!(rename(&app, &alice, &format!("name_{index}")).await.0, 200);
    }
    let (status, body) = rename(&app, &alice, "one_more").await;
    assert_eq!((status, code(&body)), (429, "rate_limited"));
    assert_eq!(body["error"]["retry_after_seconds"], 3600);
    assert_eq!(rename(&app, &bob, "bob_free").await.0, 200);
    app.clock.advance(USERNAME_WINDOW * 2);
    assert_eq!(rename(&app, &alice, "one_more").await.0, 200);
}

#[tokio::test]
async fn the_current_password_changes_it_and_replaces_every_session() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    let (_, other) = sign_in(&app, "alice", PASSWORD).await;
    let other = other["token"].as_str().unwrap().to_owned();
    let (_, status) = app
        .authorized_json("GET", PASSWORD_PATH, &alice, None)
        .await;
    assert_eq!(status, json!({ "set": true }));

    for (current, new, expected) in [
        ("wrong password", NEW, (403, "wrong_current_password")),
        ("", NEW, (403, "wrong_current_password")),
        (PASSWORD, PASSWORD, (400, "password_unchanged")),
        (PASSWORD, "short", (400, "invalid_password")),
    ] {
        let (status, body) = change(&app, &alice, current, new).await;
        assert_eq!((status, code(&body)), expected);
    }
    // Bob cannot prove a change with Alice's session's password, nor touch her account.
    assert_eq!(change(&app, &bob, "alice's guess", NEW).await.0, 403);
    assert_eq!(session(&app, &other).await.0, 200);

    let (status, body) = change(&app, &alice, PASSWORD, NEW).await;
    assert_eq!(status, 200);
    let fresh = body["token"].as_str().unwrap();
    assert_eq!(body["account"]["email"], "alice@example.com");
    for ended in [&alice, &other] {
        assert_eq!(session(&app, ended).await.0, 401);
    }
    assert_eq!(session(&app, fresh).await.0, 200);
    assert_eq!(session(&app, &bob).await.0, 200);
    for (login, password, status) in [
        ("alice", PASSWORD, 401),
        ("alice", NEW, 201),
        ("bobby", PASSWORD, 201),
    ] {
        assert_eq!(sign_in(&app, login, password).await.0, status);
    }
}

#[tokio::test]
async fn an_emailed_code_replaces_a_forgotten_password_once() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    app.clock.advance(PASSWORD_WINDOW);
    assert_eq!(
        app.authorized_json("POST", CODE_PATH, &alice, None).await.0,
        202
    );
    assert_eq!(
        app.mailer.sent.lock().unwrap().last().unwrap().to,
        EmailAddress::parse("alice@example.com").unwrap()
    );
    let emailed = app.mailer.last_code();
    // A code proves only its own address's account.
    let (status, body) = change_with_code(&app, &bob, &emailed, NEW).await;
    assert_eq!((status, code(&body)), (403, "invalid_code"));
    let (status, body) = change_with_code(&app, &alice, wrong_code(&emailed), NEW).await;
    assert_eq!((status, code(&body)), (403, "invalid_code"));
    // A refused password leaves the code usable.
    assert_eq!(
        change_with_code(&app, &alice, &emailed, "short").await.0,
        400
    );
    let (status, body) = change_with_code(&app, &alice, &emailed, NEW).await;
    assert_eq!(status, 200);
    let fresh = body["token"].as_str().unwrap();
    assert_eq!(session(&app, &alice).await.0, 401);
    assert_eq!(
        change_with_code(&app, fresh, &emailed, "a third password")
            .await
            .0,
        403
    );
    assert_eq!(sign_in(&app, "alice", NEW).await.0, 201);
    assert_eq!(sign_in(&app, "bobby", PASSWORD).await.0, 201);
}

#[tokio::test]
async fn an_account_without_a_password_sets_one_with_a_code_only() {
    let app = TestApp::new();
    app.store
        .insert_account_without_username(&EmailAddress::parse("legacy@example.com").unwrap());
    let token = app.sign_in_with_code("legacy@example.com").await;
    let (_, status) = app
        .authorized_json("GET", PASSWORD_PATH, &token, None)
        .await;
    assert_eq!(status, json!({ "set": false }));
    let (status, body) = change(&app, &token, "any password", NEW).await;
    assert_eq!((status, code(&body)), (403, "wrong_current_password"));
    app.clock.advance(PASSWORD_WINDOW);
    app.authorized_json("POST", CODE_PATH, &token, None).await;
    let emailed = app.mailer.last_code();
    let (status, body) = change_with_code(&app, &token, &emailed, NEW).await;
    assert_eq!(status, 200);
    let fresh = body["token"].as_str().unwrap();
    assert_eq!(sign_in(&app, "legacy@example.com", NEW).await.0, 201);
    // It can take a username, too.
    assert_eq!(rename(&app, fresh, "legacy").await.0, 200);
}

#[tokio::test]
async fn password_attempts_are_limited_apart_from_sign_in() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    // A stranger failing to sign in does not block the owner.
    for _ in 0..=MAX_PASSWORD_ATTEMPTS_PER_LOGIN {
        sign_in(&app, "alice@example.com", "wrong password").await;
    }
    assert_eq!(
        sign_in(&app, "alice@example.com", PASSWORD).await.0,
        429,
        "sign in is limited"
    );
    for _ in 0..MAX_PASSWORD_ATTEMPTS_PER_LOGIN {
        assert_eq!(change(&app, &token, "wrong password", NEW).await.0, 403);
    }
    let (status, body) = change(&app, &token, PASSWORD, NEW).await;
    assert_eq!((status, code(&body)), (429, "rate_limited"));
    // A new username keeps the same count.
    assert_eq!(rename(&app, &token, "renamed").await.0, 200);
    assert_eq!(change(&app, &token, PASSWORD, NEW).await.0, 429);
    app.clock.advance(PASSWORD_WINDOW * 2);
    assert_eq!(change(&app, &token, PASSWORD, NEW).await.0, 200);
}

#[tokio::test]
async fn one_client_is_limited_across_accounts() {
    let app = TestApp::new();
    let mut tokens = Vec::new();
    for name in ["alice", "bobby", "carol", "david"] {
        tokens.push(app.sign_up(&format!("{name}@example.com")).await);
    }
    let body = json!({
        "proof": { "method": "current_password", "password": "wrong password" },
        "new_password": NEW,
    });
    let mut statuses = Vec::new();
    for attempt in 0..=MAX_PASSWORD_ATTEMPTS_PER_CLIENT {
        let token = &tokens[(attempt / MAX_PASSWORD_ATTEMPTS_PER_LOGIN) as usize];
        let request = axum::http::Request::put(PASSWORD_PATH)
            .header("authorization", format!("Bearer {token}"))
            .header("content-type", "application/json")
            .header("x-dexera-client", "203.0.113.7")
            .body(axum::body::Body::from(body.to_string()))
            .unwrap();
        statuses.push(app.request_json(request).await.0);
    }
    assert_eq!(statuses.pop(), Some(429));
    assert!(statuses.iter().all(|status| *status == 403));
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
        session: SessionToken::parse(session).unwrap().digest(),
        expected: Some(expected.clone()),
        hash: PasswordHash::new(&AccountPassword::parse(NEW).unwrap()).unwrap(),
        code: None,
        replacement: new_session(),
    };
    app.clock.advance(PASSWORD_WINDOW);
    let other = app.sign_in_with_code("alice@example.com").await;
    let winner = change(&old, &token);
    assert!(app.store.change_password(&winner).await.unwrap());
    // The loser's session ended, and so did the hash it expected.
    let loser = change(&old, &other);
    assert!(!app.store.change_password(&loser).await.unwrap());
    let stale = PasswordChange {
        session: winner.replacement.token.clone(),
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
    app.clock.advance(PASSWORD_WINDOW);
    app.mailer
        .failing
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let (status, body) = app.authorized_json("POST", CODE_PATH, &token, None).await;
    assert_eq!((status, code(&body)), (503, "email_unavailable"));
    app.store.set_unavailable(true);
    for (status, body) in [
        rename(&app, &token, "other_name").await,
        change(&app, &token, PASSWORD, NEW).await,
        app.authorized_json("GET", PASSWORD_PATH, &token, None)
            .await,
    ] {
        assert_eq!((status, code(&body)), (503, "unavailable"));
        assert_eq!(
            body["error"]["message"],
            "Account settings are unavailable right now. Try again later."
        );
    }
    app.store.set_unavailable(false);
    assert_eq!(
        session(&app, &token).await.1["account"]["username"],
        "alice"
    );
    assert_eq!(sign_in(&app, "alice", PASSWORD).await.0, 201);
}
