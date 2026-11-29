//! Account settings: usernames changed by their owner (ADR 0014).

mod support;

use dexera_api::{
    auth::{
        SESSION_TTL,
        credentials::{EmailAddress, SessionToken, Username},
        username::{MAX_USERNAME_CHANGES, USERNAME_WINDOW},
    },
    clock::Clock,
    store::AuthStore,
};
use serde_json::{Value, json};
use support::TestApp;

const USERNAME_PATH: &str = "/v1/account/username";

async fn put(app: &TestApp, path: &str, token: &str, body: Value) -> (u16, Value) {
    app.authorized_json("PUT", path, token, Some(body)).await
}

async fn rename(app: &TestApp, token: &str, username: &str) -> (u16, Value) {
    put(app, USERNAME_PATH, token, json!({ "username": username })).await
}

async fn session(app: &TestApp, token: &str) -> (u16, Value) {
    app.authorized_json("GET", "/v1/auth/session", token, None)
        .await
}

fn code(body: &Value) -> &str {
    body["error"]["code"].as_str().unwrap_or_default()
}

#[tokio::test]
async fn account_changes_need_a_live_session_and_a_well_formed_body() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    let (status, body) = rename(&app, &"A".repeat(43), "any_name").await;
    assert_eq!((status, code(&body)), (401, "unauthenticated"));
    // The route never takes whose account it is.
    for body in [
        json!({ "username": "mine_now", "account": "bobby" }),
        json!({ "username": "x" }),
        json!({}),
    ] {
        assert_eq!(put(&app, USERNAME_PATH, &token, body).await.0, 400);
    }
    // The rule people read, here and in the web application, names the limits that apply.
    let (_, body) = rename(&app, &token, "x").await;
    let message = body["error"]["message"].as_str().unwrap();
    for limit in [Username::MIN_CHARS, Username::MAX_CHARS] {
        assert!(message.contains(&limit.to_string()), "{message}");
    }
    app.clock.advance(SESSION_TTL);
    assert_eq!(rename(&app, &token, "too_late").await.0, 401);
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
    // The old name is free at once.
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
async fn an_account_without_a_username_takes_one() {
    let app = TestApp::new();
    app.store
        .insert_account_without_username(&EmailAddress::parse("legacy@example.com").unwrap());
    let token = app.sign_in_with_code("legacy@example.com").await;
    assert_eq!(rename(&app, &token, "legacy").await.0, 200);
}

#[tokio::test]
async fn a_session_that_ends_before_the_write_changes_nothing() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    let digest = |token: &str| SessionToken::parse(token).unwrap().digest();
    let owner = app
        .store
        .account_by_email(&EmailAddress::parse("alice@example.com").unwrap())
        .await
        .unwrap()
        .unwrap();
    let name = Username::parse("stolen").unwrap();
    let now = app.clock.now();
    for (session, at) in [(&bob, now), (&alice, now + SESSION_TTL)] {
        assert!(
            !app.store
                .change_username(owner.id, &digest(session), &name, at)
                .await
                .unwrap()
        );
    }
    assert_eq!(
        session(&app, &alice).await.1["account"]["username"],
        "alice"
    );
}

#[tokio::test]
async fn outages_change_nothing_and_say_so() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    app.store.set_unavailable(true);
    let (status, body) = rename(&app, &token, "other_name").await;
    assert_eq!((status, code(&body)), (503, "unavailable"));
    assert_eq!(
        body["error"]["message"],
        "Account settings are unavailable right now. Try again later."
    );
    app.store.set_unavailable(false);
    assert_eq!(
        session(&app, &token).await.1["account"]["username"],
        "alice"
    );
}
