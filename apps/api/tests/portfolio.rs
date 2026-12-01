mod support;

use async_trait::async_trait;
use axum::{body::Body, http::Request};
use dexera_api::{
    clock::Timestamp,
    mock::portfolio::MockPortfolio,
    portfolio::{PortfolioData, PortfolioError, PortfolioRecords},
    store::AccountId,
    wallets::ownership::testing::TestWallet,
};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use support::{TestApp, events};

fn authorized(path: &str, token: &str) -> Request<Body> {
    Request::get(path)
        .header("authorization", format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap()
}
async fn get(app: &TestApp, path: &str) -> (u16, Value) {
    app.request_json(authorized(path, &app.session_token().await))
        .await
}
const PATHS: [&str; 1] = ["/v1/portfolio"];

#[tokio::test]
async fn portfolio_authentication_and_query_validation() {
    let app = TestApp::new();
    for path in PATHS {
        assert_eq!(
            app.request_json(Request::get(path).body(Body::empty()).unwrap())
                .await
                .0,
            401
        );
        assert_eq!(
            app.request_json(authorized(path, &"a".repeat(43))).await.0,
            401
        );
        for query in [
            "period=1d",
            "owner=other",
            "side=all",
            "outcome=flat",
            "search=%00",
            "period=7d&period=all",
            &format!("search={}", "x".repeat(101)),
        ] {
            assert_eq!(
                get(&app, &format!("{path}?{query}")).await.0,
                400,
                "{query}"
            );
        }
    }
}

#[tokio::test]
async fn snapshots_are_owned_deterministic_bounded_and_history_filters_do_not_touch_global_stats() {
    let app = TestApp::new();
    let (status, value) = get(&app, PATHS[0]).await;
    assert_eq!(status, 200);
    assert_eq!(value["period"], "30d");
    assert_eq!(value["source"], "simulated");
    // The offline market mock prices the simulation; it is current, so no notice is due.
    assert_eq!(value["prices"]["source"], "simulated");
    assert_eq!(value["prices"]["stale"], false);
    assert_eq!(value["prices"]["as_of_ms"], value["observed_at_ms"]);
    assert_eq!(value["calculation_version"], 2);
    assert_eq!(get(&app, PATHS[0]).await.1, value);
    let filtered = get(
        &app,
        "/v1/portfolio?search=missing&side=short&outcome=losses",
    )
    .await
    .1;
    assert_eq!(filtered["stats"], value["stats"]);
    assert_eq!(filtered["curve"], value["curve"]);
    assert_eq!(filtered["filtered_ids"], json!([]));
    assert_eq!(filtered["filtered_net"], "0.00");
    let all = get(&app, "/v1/portfolio?period=all").await.1;
    assert_eq!(all["curve"].as_array().unwrap().len(), 61);
    assert!(all["trades"].as_array().unwrap().len() <= 256);
    let other = app.sign_up("other-portfolio@example.com").await;
    let theirs = app.request_json(authorized(PATHS[0], &other)).await.1;
    assert_ne!(theirs["trades"], value["trades"]);
}

struct Switchable {
    failing: AtomicBool,
    mock: MockPortfolio,
}

/// An app whose portfolio provider can be switched off.
fn switchable() -> (TestApp, Arc<Switchable>) {
    let mut data = None;
    let app = TestApp::with_portfolio_data(|prices| {
        let switchable = Arc::new(Switchable {
            failing: AtomicBool::default(),
            mock: MockPortfolio::new(prices),
        });
        data = Some(switchable.clone());
        switchable
    });
    (app, data.unwrap())
}
#[async_trait]
impl PortfolioData for Switchable {
    async fn records(
        &self,
        owner: AccountId,
        at: Timestamp,
    ) -> Result<PortfolioRecords, PortfolioError> {
        if self.failing.load(Ordering::SeqCst) {
            Err(PortfolioError)
        } else {
            self.mock.records(owner, at).await
        }
    }
}
#[tokio::test]
async fn provider_outages_return_503_then_recover() {
    let (app, data) = switchable();
    data.failing.store(true, Ordering::SeqCst);
    for path in PATHS {
        assert_eq!(get(&app, path).await.0, 503);
    }
    data.failing.store(false, Ordering::SeqCst);
    assert_eq!(get(&app, PATHS[0]).await.0, 200);
}

#[tokio::test]
async fn era_reads_the_same_portfolio_positions_and_latest_trade_and_reports_failed_reads() {
    let (app, data) = switchable();
    let token = app.session_token().await;
    let value = get(&app, PATHS[0]).await.1;
    let ask = || {
        Request::post("/v1/assistant/replies").header("authorization", format!("Bearer {token}")).header("content-type", "application/json").body(Body::from(json!({
        "messages": [{"role": "user", "content": "Summarize"}], "context": {"instrument":"BTC-PERP", "interval":"1h"},
        "attachments": ["portfolio", "open_positions", "latest_trade", "open_orders"]
    }).to_string())).unwrap()
    };
    let (_, response) = events(app.send(ask()).await, usize::MAX).await;
    let text: String = response
        .iter()
        .filter(|e| e["type"] == "delta")
        .map(|e| e["text"].as_str().unwrap())
        .collect();
    assert!(
        text.replace(',', "")
            .contains(value["current"]["equity"].as_str().unwrap()),
        "{text}"
    );
    let latest = value["trades"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|t| !t["exit"].is_null())
        .max_by_key(|t| t["exit"]["at_ms"].as_i64())
        .unwrap();
    assert!(text.contains(latest["id"].as_str().unwrap()));
    for p in value["positions"].as_array().unwrap() {
        assert!(text.contains(p["trade"]["quantity"].as_str().unwrap()));
    }
    data.failing.store(true, Ordering::SeqCst);
    app.clock.advance(Duration::from_secs(1));
    let (_, unavailable) = events(app.send(ask()).await, usize::MAX).await;
    assert_eq!(
        unavailable
            .iter()
            .filter(|e| e["type"] == "tool_finished" && e["status"] == "failed")
            .count(),
        3
    );
    assert!(unavailable.iter().any(|e| {
        e["type"] == "citation"
            && e["citation"]["title"]
                .as_str()
                .is_some_and(|t| t.contains("orders"))
    }));
}

/// An account with the wallets named, each read once. The wallets' ids come with its token.
async fn with_wallets(app: &TestApp, email: &str, names: &[&str]) -> (String, Vec<String>) {
    let token = app.sign_up(email).await;
    let mut ids = Vec::new();
    for name in names {
        let wallet = TestWallet::named(name);
        let body = json!({ "address": wallet.address().checksummed(), "chain_id": 1 });
        let path = "/v1/wallets/challenges";
        let (_, challenge) = app.authorized_json("POST", path, &token, Some(body)).await;
        let signature = wallet.sign(challenge["message"].as_str().unwrap());
        let body = json!({ "challenge": challenge["id"], "signature": signature, "name": name });
        let (status, linked) = app
            .authorized_json("POST", "/v1/wallets", &token, Some(body))
            .await;
        assert_eq!(status, 201, "{linked}");
        let id = linked["id"].as_str().unwrap().to_owned();
        // Each first read takes a good part of the venue's budget for the minute.
        app.clock.advance(Duration::from_secs(60));
        let path = format!("/v1/wallets/{id}/sync");
        assert_eq!(
            app.authorized_json("POST", &path, &token, None).await.0,
            200
        );
        ids.push(id);
    }
    (token, ids)
}

#[tokio::test]
async fn linked_wallets_replace_the_demo_and_are_their_owners_alone() {
    let app = TestApp::new();
    let (ada, ids) = with_wallets(&app, "ada@example.com", &["ada", "second"]).await;
    let read = async |token: &str, query: &str| {
        app.request_json(authorized(&format!("/v1/portfolio{query}"), token))
            .await
    };
    let (status, both) = read(&ada, "?period=all").await;
    assert_eq!(status, 200, "{both}");
    assert_eq!(both["source"], "hyperliquid");
    assert_eq!(both["prices"]["source"], "hyperliquid");
    assert_eq!(both["wallets"]["included"], 2);
    assert!(!both.to_string().contains("0x"), "no address");
    let (_, one) = read(&ada, &format!("?period=all&wallet={}", ids[0])).await;
    let (_, two) = read(&ada, &format!("?period=all&wallet={}", ids[1])).await;
    let equity = |value: &Value| {
        let text = value["current"]["equity"]
            .as_str()
            .unwrap()
            .replace('.', "");
        text.parse::<i64>().unwrap()
    };
    assert!((equity(&one) + equity(&two) - equity(&both)).abs() <= 1);
    // Another account neither sees them nor can name them; its own page is the local demo.
    let bob = app.sign_up("bob@example.com").await;
    assert_eq!(read(&bob, "").await.1["source"], "simulated");
    assert_eq!(read(&bob, &format!("?wallet={}", ids[0])).await.0, 404);
    let (eve, _) = with_wallets(&app, "eve@example.com", &["eve"]).await;
    assert_eq!(read(&eve, &format!("?wallet={}", ids[0])).await.0, 404);
    assert_eq!(read(&eve, "?wallet=nonsense").await.0, 400);
    // Nothing is left once they are disconnected.
    for id in &ids {
        app.authorized_json("DELETE", &format!("/v1/wallets/{id}"), &ada, None)
            .await;
    }
    assert_eq!(read(&ada, "").await.1["source"], "simulated");
}

#[tokio::test]
async fn without_a_demo_an_account_without_wallets_has_an_empty_portfolio() {
    let app = TestApp::without_providers();
    let token = app.sign_up("ada@example.com").await;
    let (status, body) = app.request_json(authorized("/v1/portfolio", &token)).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["source"], "hyperliquid");
    assert!(body["current"].is_null() && body["wallets"].is_null() && body["stats"].is_null());
    for list in ["curve", "trades", "positions", "movements", "assets"] {
        assert_eq!(body[list], json!([]), "{list}");
    }
}

#[tokio::test]
async fn era_never_reads_linked_wallets() {
    let app = TestApp::new();
    let demo = get(&app, PATHS[0]).await.1["source"].clone();
    assert_eq!(demo, "simulated");
    let (token, ids) = with_wallets(&app, "ada@example.com", &["ada"]).await;
    let reads = app.wallets.ledger_reads();
    let ask = Request::post("/v1/assistant/replies")
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(Body::from(
            json!({
                "messages": [{ "role": "user", "content": "Summarize" }],
                "context": { "instrument": "BTC-PERP", "interval": "1h" },
                "attachments": ["portfolio", "open_positions", "latest_trade"]
            })
            .to_string(),
        ))
        .unwrap();
    let (_, reply) = events(app.send(ask).await, usize::MAX).await;
    assert_eq!(app.wallets.ledger_reads(), reads);
    let text: String = reply.iter().map(Value::to_string).collect();
    assert!(!text.contains(&ids[0][..8]));
}
