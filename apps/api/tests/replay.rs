mod support;
use dexera_api::{store::WalletId, wallets::store::WalletStore};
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
    let app = TestApp::new();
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
    let start = trade["closed_at_ms"].as_i64().unwrap() / 60_000 * 60_000;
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
async fn an_old_ledger_recovers_the_same_pre_exit_position_or_reports_missing_history() {
    let app = TestApp::new();
    let token = app.session_token().await;
    app.link(&token, "legacy").await;
    let (_, portfolio) = app
        .authorized_json("GET", "/v1/portfolio?period=all", &token, None)
        .await;
    let trade = &portfolio["trades"][0];
    let owner = app.store.account_named("member").unwrap().id;
    let wallet = WalletId::parse(trade["replay_ref"]["wallet"].as_str().unwrap()).unwrap();
    let number = trade["replay_ref"]["number"].as_u64().unwrap() as u32;
    let start = trade["closed_at_ms"].as_i64().unwrap() / 60_000 * 60_000;
    let path = format!(
        "/v1/replay?instrument={}-PERP&start_ms={start}&wallet={wallet}&number={number}",
        trade["asset"].as_str().unwrap()
    );
    let (status, current) = app.authorized_json("GET", &path, &token, None).await;
    assert_eq!(status, 200);
    assert!(current["position"].is_object());
    let stored = app.wallets.ledger(owner, wallet).await.unwrap().unwrap();
    let mut ledger = stored.ledger.unwrap();
    ledger
        .trips
        .iter_mut()
        .find(|t| t.number == number)
        .unwrap()
        .before_exit = None;
    assert!(
        app.wallets
            .save_ledger(owner, wallet, stored.revision, &ledger)
            .await
            .unwrap()
    );
    assert_eq!(
        app.authorized_json("GET", &path, &token, None).await.1,
        current
    );
    // A changed pre-exit basis must not silently reprice an in-progress session.
    let pinned = format!("{path}&version={}", current["version"].as_str().unwrap());
    let mut revised = ledger.clone();
    let trip = revised
        .trips
        .iter_mut()
        .find(|t| t.number == number)
        .unwrap();
    trip.entry_value = trip
        .entry_value
        .plus(dexera_api::wallets::units::Fixed::from_units(1))
        .unwrap();
    assert!(
        app.wallets
            .save_ledger(owner, wallet, stored.revision + 1, &revised)
            .await
            .unwrap()
    );
    assert_eq!(
        app.authorized_json("GET", &pinned, &token, None).await.0,
        409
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
