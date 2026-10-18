mod support;

use dexera_api::{
    auth::{
        MAX_PASSWORD_ATTEMPTS_PER_LOGIN,
        credentials::{EmailAddress, SessionToken},
        password::{AccountPassword, PasswordHash},
    },
    clock::{Clock, days},
    store::{AuthStore, Login, NewSession, PasswordChange},
};
use serde_json::json;
use support::{PASSWORD, TestApp};

const USERNAME: &str = "/v1/account/username";
const PASSWORD_PATH: &str = "/v1/account/password";

#[tokio::test]
async fn usernames_are_owner_scoped_unique_and_used_for_sign_in() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    assert_eq!(
        app.post_json(USERNAME, json!({"username":"new_name"}))
            .await
            .0,
        405
    );
    assert_eq!(
        app.authorized_json(
            "PUT",
            USERNAME,
            "missing",
            Some(json!({"username":"new_name"}))
        )
        .await
        .0,
        401
    );
    for name in ["support", "BOBBY"] {
        assert_eq!(
            app.authorized_json("PUT", USERNAME, &alice, Some(json!({"username":name})))
                .await
                .0,
            409
        );
    }
    assert_eq!(
        app.authorized_json("PUT", USERNAME, &alice, Some(json!({"username":"x"})))
            .await
            .0,
        400
    );
    assert_eq!(
        app.authorized_json(
            "PUT",
            USERNAME,
            &alice,
            Some(json!({"username":"new_name", "account":"bobby"}))
        )
        .await
        .0,
        400
    );
    let updated = app
        .authorized_json(
            "PUT",
            USERNAME,
            &alice,
            Some(json!({"username":"Alice_New"})),
        )
        .await;
    assert_eq!(updated.0, 200);
    assert_eq!(updated.1["username"], "Alice_New");
    assert_eq!(
        app.authorized_json("GET", "/v1/auth/session", &bob, None)
            .await
            .1["account"]["username"],
        "bobby"
    );
    for (login, status) in [
        ("alice", 401),
        ("alice_new", 201),
        ("alice@example.com", 201),
    ] {
        assert_eq!(
            app.post_json(
                "/v1/auth/password-session",
                json!({"login":login,"password":PASSWORD})
            )
            .await
            .0,
            status
        );
    }
    assert_eq!(
        app.authorized_json(
            "PUT",
            USERNAME,
            &alice,
            Some(json!({"username":"ALICE_NEW"}))
        )
        .await
        .0,
        200
    );
    app.store.set_unavailable(true);
    assert_eq!(
        app.authorized_json(
            "PUT",
            USERNAME,
            &alice,
            Some(json!({"username":"other_name"}))
        )
        .await
        .0,
        503
    );
}

#[tokio::test]
async fn concurrent_username_claims_have_one_winner() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    let (one, two) = tokio::join!(
        app.authorized_json(
            "PUT",
            USERNAME,
            &alice,
            Some(json!({"username":"shared_name"}))
        ),
        app.authorized_json(
            "PUT",
            USERNAME,
            &bob,
            Some(json!({"username":"SHARED_NAME"}))
        )
    );
    let mut statuses = [one.0, two.0];
    statuses.sort_unstable();
    assert_eq!(statuses, [200, 409]);
}

#[tokio::test]
async fn password_changes_rotate_every_session_and_refuse_wrong_or_unchanged_passwords() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    let other = app
        .post_json(
            "/v1/auth/password-session",
            json!({"login":"alice", "password":PASSWORD}),
        )
        .await
        .1["token"]
        .as_str()
        .unwrap()
        .to_owned();
    let new = "another strong password";
    let wrong = app
        .authorized_json(
            "PUT",
            PASSWORD_PATH,
            &token,
            Some(json!({"current_password":"wrong password", "new_password":new})),
        )
        .await;
    assert_eq!(
        (wrong.0, wrong.1["error"]["code"].as_str()),
        (403, Some("current_password_incorrect"))
    );
    assert_eq!(
        app.authorized_json(
            "PUT",
            PASSWORD_PATH,
            &token,
            Some(json!({"current_password":PASSWORD,"new_password":PASSWORD}))
        )
        .await
        .0,
        400
    );
    assert_eq!(
        app.authorized_json(
            "PUT",
            PASSWORD_PATH,
            &token,
            Some(json!({"current_password":PASSWORD,"new_password":"short"}))
        )
        .await
        .0,
        400
    );
    let result = app
        .authorized_json(
            "PUT",
            PASSWORD_PATH,
            &token,
            Some(json!({"current_password":PASSWORD,"new_password":new})),
        )
        .await;
    assert_eq!(result.0, 200);
    let fresh = result.1["token"].as_str().unwrap();
    assert_ne!(fresh, token);
    for expired in [&token, &other] {
        assert_eq!(
            app.authorized_json("GET", "/v1/auth/session", expired, None)
                .await
                .0,
            401
        );
    }
    for live in [fresh, &bob] {
        assert_eq!(
            app.authorized_json("GET", "/v1/auth/session", live, None)
                .await
                .0,
            200
        );
    }
    for (password, status) in [(PASSWORD, 401), (new, 201)] {
        assert_eq!(
            app.post_json(
                "/v1/auth/password-session",
                json!({"login":"alice","password":password})
            )
            .await
            .0,
            status
        );
    }
    assert_eq!(
        app.post_json(
            "/v1/auth/password-session",
            json!({"login":"bobby","password":PASSWORD})
        )
        .await
        .0,
        201
    );
}

#[tokio::test]
async fn password_attempts_are_bounded_even_after_renaming() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    for _ in 0..MAX_PASSWORD_ATTEMPTS_PER_LOGIN {
        assert_eq!(app.authorized_json("PUT", PASSWORD_PATH, &token, Some(json!({"current_password":"wrong password","new_password":"new strong password"}))).await.0,403);
    }
    assert_eq!(
        app.authorized_json(
            "PUT",
            PASSWORD_PATH,
            &token,
            Some(json!({"current_password":PASSWORD,"new_password":"new strong password"}))
        )
        .await
        .0,
        429
    );
    // Changing the public login must not reset the password-change guess budget.
    assert_eq!(
        app.authorized_json("PUT", USERNAME, &token, Some(json!({"username":"renamed"})))
            .await
            .0,
        200
    );
    assert_eq!(
        app.authorized_json(
            "PUT",
            PASSWORD_PATH,
            &token,
            Some(json!({"current_password":PASSWORD,"new_password":"new strong password"}))
        )
        .await
        .0,
        429
    );
}

#[tokio::test]
async fn stale_hashes_and_revoked_sessions_cannot_commit_or_create_a_late_password_session() {
    let app = TestApp::new();
    let token = app.sign_up("alice@example.com").await;
    let login = Login::Email(EmailAddress::parse("alice@example.com").unwrap());
    let (account, old) = app.store.password_account(&login).await.unwrap().unwrap();
    let old = old.unwrap();
    let fresh = SessionToken::generate().unwrap();
    let session = NewSession {
        token: fresh.digest(),
        account: account.id,
        created_at: app.clock.now(),
        expires_at: app.clock.now() + days(30),
    };
    let change = PasswordChange {
        previous_session: SessionToken::parse(&token).unwrap().digest(),
        expected_hash: old.clone(),
        password_hash: PasswordHash::new(&AccountPassword::parse("a different password").unwrap())
            .unwrap(),
        replacement: session.clone(),
    };
    assert!(app.store.change_password(&change).await.unwrap());
    assert!(!app.store.change_password(&change).await.unwrap());
    assert!(
        !app.store
            .insert_password_session(&session, &old)
            .await
            .unwrap()
    );
    assert_eq!(app.store.session_count(), 1);
    app.store.set_unavailable(true);
    assert_eq!(
        app.authorized_json(
            "PUT",
            PASSWORD_PATH,
            fresh.as_str(),
            Some(
                json!({"current_password":"a different password","new_password":"another password"})
            )
        )
        .await
        .0,
        503
    );
}

#[tokio::test]
async fn a_legacy_account_without_a_password_cannot_set_one_without_proof() {
    let app = TestApp::new();
    app.store
        .insert_account_without_username(&EmailAddress::parse("legacy@example.com").unwrap());
    assert_eq!(
        app.post_json(
            "/v1/auth/email-codes",
            json!({"email":"legacy@example.com"})
        )
        .await
        .0,
        202
    );
    let signed = app
        .post_json(
            "/v1/auth/session",
            json!({"email":"legacy@example.com","code":app.mailer.last_code()}),
        )
        .await;
    let token = signed.1["token"].as_str().unwrap();
    assert_eq!(
        app.authorized_json(
            "PUT",
            PASSWORD_PATH,
            token,
            Some(json!({"current_password":"guessed password","new_password":"new password"}))
        )
        .await
        .0,
        403
    );
    assert_eq!(
        app.authorized_json("GET", "/v1/auth/session", token, None)
            .await
            .0,
        200
    );
}
