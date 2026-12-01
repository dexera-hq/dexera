mod support;
use axum::{body::Body, http::Request};
use dexera_api::{journal::JournalDraft, store::WalletId, wallets::store::WalletStore};
use serde_json::{Value, json};
use support::TestApp;

async fn owned(app: &TestApp, token: &str) -> (String, Value) {
    app.link(token, "journal").await;
    let (status, portfolio) = app
        .authorized_json("GET", "/v1/portfolio?period=all", token, None)
        .await;
    assert_eq!(status, 200, "{portfolio}");
    let trade = portfolio["trades"]
        .as_array()
        .unwrap()
        .first()
        .expect("closed trade")
        .clone();
    let path = format!(
        "/v1/journal/{}/{}",
        trade["wallet_id"].as_str().unwrap(),
        trade["trade_number"]
    );
    (path, trade)
}
fn draft(version: Value, notes: &str) -> Value {
    json!({"version":version,"notes":notes,"tags":["Breakout","Review"]})
}
#[tokio::test]
async fn notes_are_private_versioned_and_keep_the_canonical_trade() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bob@example.com").await;
    let (path, trade) = owned(&app, &alice).await;
    assert_eq!(
        app.authorized_json("GET", &path, &alice, None).await.1,
        json!({"entry":null})
    );
    let (status, first) = app
        .authorized_json(
            "PUT",
            &path,
            &alice,
            Some(draft(
                Value::Null,
                "Wait for confirmation.\nKeep risk bounded.",
            )),
        )
        .await;
    assert_eq!(status, 200, "{first}");
    assert_eq!(first["trade"], trade);
    assert_eq!(
        app.authorized_json("GET", "/v1/journal", &bob, None)
            .await
            .1,
        json!({"entries":[]})
    );
    for method in ["GET", "PUT", "DELETE"] {
        let body = match method {
            "PUT" => Some(draft(Value::Null, "stolen")),
            "DELETE" => Some(json!({"version":first["version"]})),
            _ => None,
        };
        assert_eq!(app.authorized_json(method, &path, &bob, body).await.0, 404);
    }
    let (status, second) = app
        .authorized_json(
            "PUT",
            &path,
            &alice,
            Some(draft(first["version"].clone(), "Reviewed")),
        )
        .await;
    assert_eq!(status, 200);
    assert_ne!(second["version"], first["version"]);
    assert_eq!(second["trade"], first["trade"]);
    assert_eq!(
        app.authorized_json(
            "PUT",
            &path,
            &alice,
            Some(draft(first["version"].clone(), "stale"))
        )
        .await
        .0,
        409
    );
    assert_eq!(
        app.authorized_json(
            "DELETE",
            &path,
            &alice,
            Some(json!({"version":first["version"]}))
        )
        .await
        .0,
        409
    );
    assert_eq!(
        app.authorized_json(
            "DELETE",
            &path,
            &alice,
            Some(json!({"version":second["version"]}))
        )
        .await
        .0,
        204
    );
    let (_, recreated) = app
        .authorized_json("PUT", &path, &alice, Some(draft(Value::Null, "New review")))
        .await;
    assert_ne!(recreated["version"], first["version"]);
    assert_eq!(
        app.authorized_json(
            "PUT",
            &path,
            &alice,
            Some(draft(second["version"].clone(), "stale after recreate"))
        )
        .await
        .0,
        409
    );
}
#[tokio::test]
async fn malformed_oversized_empty_duplicate_tags_and_forged_results_are_refused() {
    let app = TestApp::new();
    let token = app.session_token().await;
    let (path, _) = owned(&app, &token).await;
    for body in [
        json!({"notes":"","tags":[]}),
        json!({"notes":"ok","tags":["Breakout","breakout"]}),
        json!({"notes":"ok","tags":["x".repeat(25)]}),
        json!({"notes":"ok","tags":["a","b","c","d","e","f"]}),
        json!({"notes":"x".repeat(2001),"tags":[]}),
        json!({"notes":"bad\u{0}text","tags":[]}),
        json!({"notes":"ok","tags":["line\nbreak"]}),
        json!({"notes":"ok","tags":[" untrimmed"]}),
        json!({"notes":"ok","tags":[],"version":"invalid"}),
        json!({"notes":"ok","tags":[],"trade":{"net_pnl":"999999.00"}}),
    ] {
        assert_eq!(
            app.authorized_json("PUT", &path, &token, Some(body.clone()))
                .await
                .0,
            400,
            "{body}"
        );
    }
    assert!(
        JournalDraft {
            version: None,
            notes: "é".repeat(2000),
            tags: vec!["Plan".to_owned()]
        }
        .valid()
    );
    assert_eq!(
        app.authorized_json("GET", "/v1/journal", &token, None)
            .await
            .1,
        json!({"entries":[]})
    );
    let response = app
        .send(
            Request::put(&path)
                .header("authorization", format!("Bearer {token}"))
                .header("content-type", "application/json")
                .body(Body::from("x".repeat(16385)))
                .unwrap(),
        )
        .await;
    assert_eq!(response.status(), 400);
}
#[tokio::test]
async fn concurrent_creates_have_one_winner_and_outages_never_save() {
    let app = TestApp::new();
    let token = app.session_token().await;
    let (path, _) = owned(&app, &token).await;
    let (one, two) = tokio::join!(
        app.authorized_json("PUT", &path, &token, Some(draft(Value::Null, "one"))),
        app.authorized_json("PUT", &path, &token, Some(draft(Value::Null, "two")))
    );
    let mut statuses = [one.0, two.0];
    statuses.sort();
    assert_eq!(statuses, [200, 409]);
    app.journal.set_unavailable(true);
    assert_eq!(app.authorized_json("GET", &path, &token, None).await.0, 503);
    app.journal.set_unavailable(false);
    assert!(app.authorized_json("GET", &path, &token, None).await.1["entry"].is_object());
}
#[tokio::test]
async fn snapshots_survive_ledger_retention_but_a_disconnected_wallet_is_inaccessible() {
    let app = TestApp::new();
    let token = app.session_token().await;
    let (path, trade) = owned(&app, &token).await;
    let (_, first) = app
        .authorized_json(
            "PUT",
            &path,
            &token,
            Some(draft(Value::Null, "Keep this lesson")),
        )
        .await;
    // The session helper's owner is obtained from its authenticated session, not from a supplied id.
    let owner = app.store.account_named("member").unwrap().id;
    let wallet = WalletId::parse(trade["wallet_id"].as_str().unwrap()).unwrap();
    let stored = app.wallets.ledger(owner, wallet).await.unwrap().unwrap();
    let mut ledger = stored.ledger.unwrap();
    ledger.trips.clear();
    app.wallets
        .save_ledger(owner, wallet, stored.revision, &ledger)
        .await
        .unwrap();
    assert_eq!(
        app.authorized_json("GET", &path, &token, None).await.1["entry"]["trade"],
        trade
    );
    assert_eq!(
        app.authorized_json(
            "PUT",
            &path,
            &token,
            Some(draft(first["version"].clone(), "Still editable"))
        )
        .await
        .0,
        200
    );
    assert_eq!(
        app.authorized_json("DELETE", &format!("/v1/wallets/{wallet}"), &token, None)
            .await
            .0,
        204
    );
    assert_eq!(app.authorized_json("GET", &path, &token, None).await.0, 404);
    assert_eq!(
        app.authorized_json("GET", "/v1/journal", &token, None)
            .await
            .1,
        json!({"entries":[]})
    );
}
#[tokio::test]
async fn anonymous_and_unknown_trades_are_refused() {
    let app = TestApp::new();
    assert_eq!(
        app.send(Request::get("/v1/journal").body(Body::empty()).unwrap())
            .await
            .status(),
        401
    );
    let token = app.session_token().await;
    let (path, _) = owned(&app, &token).await;
    let missing = format!("{}/4294967295", path.rsplit_once('/').unwrap().0);
    assert_eq!(
        app.authorized_json(
            "PUT",
            &missing,
            &token,
            Some(draft(Value::Null, "invented trade"))
        )
        .await
        .0,
        404
    );
}
