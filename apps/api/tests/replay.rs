mod support;
use dexera_api::store::WalletId;
use std::sync::atomic::Ordering;
use support::{START, TestApp};

#[tokio::test]
async fn every_catalog_market_can_replay_without_a_wallet_and_returns_only_revealed_bars() {
    let app = TestApp::new();
    let token = app.session_token().await;
    let (_, catalog) = app
        .authorized_json("GET", "/v1/market/instruments", &token, None)
        .await;
    let start = (START.unix_ms() / 60_000 - 200) * 60_000;
    for instrument in catalog["instruments"].as_array().unwrap() {
        let id = instrument["id"].as_str().unwrap();
        let path = format!("/v1/replay?instrument={id}&start_ms={start}");
        let (status, begin) = app.authorized_json("GET", &path, &token, None).await;
        assert_eq!(status, 200, "{id}: {begin}");
        let bars = begin["candles"].as_array().unwrap();
        assert!(
            !bars.is_empty()
                && bars
                    .iter()
                    .all(|b| b["time_ms"].as_i64().unwrap() + 60_000 <= start)
        );
        assert!(begin["position"].is_null());
        assert!(begin["next_trade"].is_null());
        let next = format!(
            "{path}&step=1&side=long&entered=1&end_ms={}&version={}",
            begin["end_ms"],
            begin["version"].as_str().unwrap()
        );
        let (status, held) = app.authorized_json("GET", &next, &token, None).await;
        assert_eq!(status, 200);
        assert_eq!(held["candles"].as_array().unwrap().len(), bars.len() + 1);
        assert_eq!(held["position"]["quantity"], 1.);
        assert!(held["position"]["actual_net"].is_null());
        assert!(held["next_trade"].is_null());
        assert_eq!(
            app.authorized_json("GET", &next, &token, None).await.1,
            held
        );
        // Simulate normal time between market changes to respect the per-owner window budget.
        app.clock.advance(std::time::Duration::from_secs(10));
    }
}
#[tokio::test]
async fn invalid_actions_changed_history_and_a_foreign_wallet_are_refused() {
    let app = TestApp::simulated_wallets();
    let token = app.session_token().await;
    let start = (START.unix_ms() / 60_000 - 200) * 60_000;
    let base = format!("/v1/replay?instrument=SOL-USDC&start_ms={start}");
    for tail in [
        "&side=short&entered=1&step=1",
        "&exit=1&step=2",
        "&step=181",
        "&side=long&entered=4&step=3",
        "&number=1",
        "&end_ms=0",
        "&version=invalid",
    ] {
        assert_eq!(
            app.authorized_json("GET", &format!("{base}{tail}"), &token, None)
                .await
                .0,
            400
        );
    }
    assert_eq!(
        app.authorized_json(
            "GET",
            &format!("{base}&version={}", "a".repeat(64)),
            &token,
            None
        )
        .await
        .0,
        409
    );
    app.link(&token, "replay").await;
    let (_, portfolio) = app
        .authorized_json("GET", "/v1/portfolio?period=all", &token, None)
        .await;
    let trade = &portfolio["trades"][0];
    let start = trade["opened_at_ms"].as_i64().unwrap() / 60_000 * 60_000;
    let path = format!(
        "/v1/replay?instrument={}-PERP&start_ms={start}&wallet={}&number={}",
        trade["asset"].as_str().unwrap(),
        trade["replay_ref"]["wallet"].as_str().unwrap(),
        trade["replay_ref"]["number"]
    );
    let other = app.sign_up("other@example.com").await;
    assert_eq!(app.authorized_json("GET", &path, &other, None).await.0, 404);
    let (status, before) = app.authorized_json("GET", &path, &token, None).await;
    assert_eq!(status, 200, "{before}");
    assert!(before["position"]["actual_net"].is_null());
    assert!(before["next_trade"].is_null());
    let (status, after) = app
        .authorized_json("GET", &format!("{path}&step=1&exit=1"), &token, None)
        .await;
    assert_eq!(status, 200);
    let actual = after["position"]["actual_net"].as_f64().unwrap();
    assert_eq!(format!("{actual:.2}"), trade["net_pnl"].as_str().unwrap());
    let (_, unchanged) = app
        .authorized_json("GET", "/v1/portfolio?period=all", &token, None)
        .await;
    assert_eq!(unchanged["trades"], portfolio["trades"]);
}

#[tokio::test]
async fn only_a_completed_replay_can_continue_to_the_following_wallet_trade() {
    let app = TestApp::simulated_wallets();
    let token = app.session_token().await;
    app.link(&token, "sequence").await;
    let (_, portfolio) = app
        .authorized_json("GET", "/v1/portfolio?period=all", &token, None)
        .await;
    let trades = portfolio["trades"].as_array().unwrap();
    let ordered: Vec<_> = portfolio["closed_ids"]
        .as_array()
        .unwrap()
        .iter()
        .map(|id| trades.iter().find(|t| t["id"] == *id).unwrap())
        .filter(|t| t["net_pnl"].is_string() && t["opened_at_ms"].is_number())
        .collect();
    assert!(ordered.len() > 2);
    let path = |trade: &serde_json::Value| {
        let start = trade["opened_at_ms"].as_i64().unwrap() / 60_000 * 60_000;
        format!(
            "/v1/replay?instrument={}-PERP&start_ms={start}&wallet={}&number={}",
            trade["asset"].as_str().unwrap(),
            trade["replay_ref"]["wallet"].as_str().unwrap(),
            trade["replay_ref"]["number"]
        )
    };
    let finished = |trade| format!("{}&step=1&exit=1", path(trade));
    let other = app.sign_up("second@example.com").await;
    assert_eq!(
        app.authorized_json("GET", &finished(ordered[0]), &other, None)
            .await
            .0,
        404
    );
    let (_, frame) = app
        .authorized_json("GET", &finished(ordered[0]), &token, None)
        .await;
    let next = ordered[1];
    assert_eq!(
        frame["next_trade"],
        serde_json::json!({
            "instrument": format!("{}-PERP", next["asset"].as_str().unwrap()),
            "short": next["side"] == "short",
            "number": next["replay_ref"]["number"],
            "opened_at_ms": next["opened_at_ms"],
        })
    );
    let (_, opening) = app.authorized_json("GET", &path(next), &token, None).await;
    assert_eq!(opening["cursor_ms"], next["opened_at_ms"]);
    assert!(opening["next_trade"].is_null());
    assert!(opening["position"]["actual_net"].is_null());
    let (_, last) = app
        .authorized_json("GET", &finished(ordered.last().unwrap()), &token, None)
        .await;
    assert!(last["position"]["actual_net"].is_number());
    assert!(last["next_trade"].is_null());
    app.venue.empty.store(true, Ordering::Relaxed);
    let (_, missing) = app
        .authorized_json("GET", &path(ordered[0]), &token, None)
        .await;
    assert_eq!(missing["missing_basis"], true);
    assert_eq!(missing["next_trade"], frame["next_trade"]);
}

#[tokio::test]
async fn opening_fill_controls_the_first_frame_and_missing_executions_are_explicit() {
    let app = TestApp::simulated_wallets();
    let token = app.session_token().await;
    app.link(&token, "legacy").await;
    let (_, portfolio) = app
        .authorized_json("GET", "/v1/portfolio?period=all", &token, None)
        .await;
    let trade = &portfolio["trades"][0];
    let wallet = WalletId::parse(trade["replay_ref"]["wallet"].as_str().unwrap()).unwrap();
    let number = trade["replay_ref"]["number"].as_u64().unwrap() as u32;
    let start = trade["opened_at_ms"].as_i64().unwrap() / 60_000 * 60_000;
    let path = format!(
        "/v1/replay?instrument={}-PERP&start_ms={start}&wallet={wallet}&number={number}",
        trade["asset"].as_str().unwrap()
    );
    let (status, current) = app.authorized_json("GET", &path, &token, None).await;
    assert_eq!(status, 200);
    assert!(current["position"].is_object());
    assert_eq!(current["cursor_ms"], trade["opened_at_ms"]);
    assert_eq!(current["source"], "simulated");
    let p = &current["position"];
    assert_eq!(p["net"].as_f64().unwrap(), -p["fees"].as_f64().unwrap());
    assert_eq!(p["funding"], 0.0);
    assert_eq!(p["basis"], p["opening_price"]);
    assert_eq!(
        p["opening_price"],
        current["candles"].as_array().unwrap().last().unwrap()["close"]
    );
    app.venue.down.store(true, Ordering::Relaxed);
    assert_eq!(app.authorized_json("GET", &path, &token, None).await.0, 503);
    app.venue.down.store(false, Ordering::Relaxed);
    app.venue.empty.store(true, Ordering::Relaxed);
    let (status, unavailable) = app.authorized_json("GET", &path, &token, None).await;
    assert_eq!(status, 200);
    assert_eq!(unavailable["missing_basis"], true);
    assert!(unavailable["position"].is_null());
}
