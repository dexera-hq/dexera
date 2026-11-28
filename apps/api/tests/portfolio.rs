mod support;

use async_trait::async_trait;
use axum::{body::Body, http::Request};
use dexera_api::{
    auth::SESSION_TTL,
    clock::Timestamp,
    mock::portfolio::MockPortfolio,
    portfolio::{PortfolioData, PortfolioError, PortfolioRecords},
    store::AccountId,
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
const PATHS: [&str; 2] = ["/v1/portfolio", "/v1/portfolio/stream"];

#[tokio::test]
async fn portfolio_authentication_query_validation_and_absent_providers() {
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
    let absent = TestApp::without_providers();
    for path in PATHS {
        let (status, body) = get(&absent, path).await;
        assert_eq!(status, 503);
        assert_eq!(
            body["error"]["message"],
            "Portfolio is unavailable right now. Try again later."
        );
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
    assert_eq!(value["calculation_version"], 1);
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

#[tokio::test]
async fn stream_starts_immediately_revalues_every_five_seconds_and_is_bounded() {
    let app = TestApp::new();
    let token = app.session_token().await;
    let value = get(&app, PATHS[0]).await.1;
    let response = app.send(authorized(PATHS[1], &token)).await;
    assert_eq!(response.status(), 200);
    let (_, updates) = events(response, usize::MAX).await;
    let snapshots: Vec<_> = updates
        .iter()
        .filter(|v| v["type"] == "snapshot")
        .map(|v| &v["snapshot"])
        .collect();
    assert_eq!(snapshots.len(), 120);
    assert_eq!(*snapshots[0], value);
    for pair in snapshots.windows(2) {
        assert_eq!(
            pair[1]["observed_at_ms"].as_i64().unwrap()
                - pair[0]["observed_at_ms"].as_i64().unwrap(),
            5000
        );
    }
    let catch_up = get(&app, PATHS[0]).await.1;
    let (_, connected) = events(app.send(authorized(PATHS[1], &token)).await, 1).await;
    assert_eq!(connected[0]["snapshot"], catch_up);
}

#[tokio::test]
async fn revocation_and_expiry_stop_streams_and_reconnections_require_sign_in() {
    for revoke in [true, false] {
        let app = TestApp::new();
        let token = app.session_token().await;
        let response = app.send(authorized(PATHS[1], &token)).await;
        if revoke {
            assert_eq!(
                app.authorized_json("DELETE", "/v1/auth/session", &token, None)
                    .await
                    .0,
                204
            );
        } else {
            app.clock.advance(SESSION_TTL);
        }
        assert!(events(response, usize::MAX).await.1.is_empty());
        for path in PATHS {
            assert_eq!(app.request_json(authorized(path, &token)).await.0, 401);
        }
    }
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
async fn provider_outages_return_503_or_one_terminal_stream_error_then_recover() {
    let (app, data) = switchable();
    let token = app.session_token().await;
    let response = app.send(authorized(PATHS[1], &token)).await;
    data.failing.store(true, Ordering::SeqCst);
    let (_, updates) = events(response, usize::MAX).await;
    assert_eq!(updates.first().unwrap()["type"], "snapshot");
    assert_eq!(updates.last().unwrap()["type"], "error");
    assert_eq!(updates.iter().filter(|e| e["type"] == "error").count(), 1);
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

#[tokio::test]
async fn an_active_stream_rechecks_its_session_within_fifteen_seconds() {
    use futures_util::StreamExt;
    let app = TestApp::new();
    let token = app.session_token().await;
    let response = app.send(authorized(PATHS[1], &token)).await;
    let mut body = response.into_body().into_data_stream();
    assert!(
        String::from_utf8(body.next().await.unwrap().unwrap().to_vec())
            .unwrap()
            .starts_with("retry:")
    );
    assert!(
        String::from_utf8(body.next().await.unwrap().unwrap().to_vec())
            .unwrap()
            .contains("snapshot")
    );
    assert_eq!(
        app.authorized_json("DELETE", "/v1/auth/session", &token, None)
            .await
            .0,
        204
    );
    let mut remaining = 0;
    while let Some(frame) = body.next().await {
        assert!(
            !String::from_utf8(frame.unwrap().to_vec())
                .unwrap()
                .contains("error")
        );
        remaining += 1;
    }
    // Ticks at 5 and 10 seconds may precede the periodic check; none reaches 15 seconds.
    assert_eq!(remaining, 2);
}
