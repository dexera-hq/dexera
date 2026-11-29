mod support;

use axum::{body::Body, http::Request};
use dexera_api::{
    AppState,
    market::{
        MAX_CANDLES, MAX_STREAM_UPDATES,
        logo::{LOGO_CACHE_CONTROL, LOGO_CONTENT_SECURITY_POLICY, LogoImage},
    },
    mock::market::LISTED_AT_SECONDS,
    router,
};
use http_body_util::BodyExt;
use serde_json::Value;
use support::{START, TestApp, events};
use tower::ServiceExt;

/// A signed-in GET; every market route requires a session.
async fn get(app: &TestApp, path: &str) -> (u16, Value) {
    app.request_json(authorized(app, path).await).await
}

async fn authorized(app: &TestApp, path: &str) -> Request<Body> {
    let token = app.session_token().await;
    Request::get(path)
        .header("authorization", format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap()
}

fn time(candle: &Value) -> i64 {
    candle["time_ms"].as_i64().unwrap()
}

#[tokio::test]
async fn the_catalog_lists_simulated_instruments() {
    let app = TestApp::new();
    let (status, body) = get(&app, "/v1/market/instruments").await;
    assert_eq!(status, 200);
    assert_eq!(body["source"], "simulated");
    let instruments = body["instruments"].as_array().unwrap();
    assert_eq!(instruments.len(), 14);
    assert_eq!(instruments[0]["id"], "BTC-PERP");
    assert_eq!(instruments[0]["name"], "Bitcoin");
    assert_eq!(instruments[0]["venue"], "Simulated");
    assert_eq!(instruments[0]["kind"], "perpetual");
    assert!(instruments.iter().any(|item| item["kind"] == "spot"));
}

#[tokio::test]
async fn candles_are_contiguous_deterministic_and_end_with_the_forming_candle() {
    let app = TestApp::new();
    let path = "/v1/market/candles?instrument=ETH-PERP&interval=1h";
    let (status, body) = get(&app, path).await;
    assert_eq!(status, 200);
    assert_eq!(body["interval"], "1h");
    assert_eq!(body["source"], "simulated");
    let candles = body["candles"].as_array().unwrap();
    assert_eq!(candles.len(), 300);
    assert!(
        candles
            .windows(2)
            .all(|pair| time(&pair[1]) - time(&pair[0]) == 3_600_000)
    );
    let last = candles.last().unwrap();
    assert!(time(last) <= START.unix_ms() && START.unix_ms() < time(last) + 3_600_000);
    for candle in candles {
        let (open, high, low, close) = (
            candle["open"].as_f64().unwrap(),
            candle["high"].as_f64().unwrap(),
            candle["low"].as_f64().unwrap(),
            candle["close"].as_f64().unwrap(),
        );
        assert!(low <= open.min(close) && high >= open.max(close));
    }
    assert_eq!(get(&app, path).await.1, body);

    // Paging back continues exactly where the first page started.
    let first = time(&candles[0]);
    let (_, older) = get(&app, &format!("{path}&limit=24&before_ms={first}")).await;
    let older = older["candles"].as_array().unwrap();
    assert_eq!(older.len(), 24);
    assert_eq!(time(older.last().unwrap()), first - 3_600_000);
}

#[tokio::test]
async fn history_starts_at_the_listing_date() {
    let app = TestApp::new();
    let listed_ms = LISTED_AT_SECONDS * 1000;
    let (_, body) = get(
        &app,
        &format!(
            "/v1/market/candles?instrument=BTC-PERP&interval=1d&before_ms={}",
            listed_ms + 3 * 86_400_000
        ),
    )
    .await;
    let candles = body["candles"].as_array().unwrap();
    assert_eq!(candles.len(), 3);
    assert_eq!(time(&candles[0]), listed_ms);
    let (status, body) = get(
        &app,
        &format!("/v1/market/candles?instrument=BTC-PERP&interval=1d&before_ms={listed_ms}"),
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(body["candles"], Value::Array(Vec::new()));
}

#[tokio::test]
async fn malformed_and_unknown_queries_are_rejected() {
    let app = TestApp::new();
    for query in [
        "instrument=BTC-PERP",
        "instrument=BTC-PERP&interval=2m",
        "instrument=btc-perp&interval=1m",
        "instrument=BTC-PERP&interval=1m&limit=0",
        &format!("instrument=BTC-PERP&interval=1m&limit={}", MAX_CANDLES + 1),
        "instrument=BTC-PERP&interval=1m&extra=1",
    ] {
        let (status, body) = get(&app, &format!("/v1/market/candles?{query}")).await;
        assert_eq!(status, 400, "{query}");
        assert_eq!(body["error"]["code"], "invalid_request");
    }
    let (status, body) = get(&app, "/v1/market/candles?instrument=XYZ-PERP&interval=1m").await;
    assert_eq!(status, 404);
    assert_eq!(body["error"]["code"], "unknown_instrument");
    let (status, _) = get(&app, "/v1/market/stream?instrument=XYZ-PERP&interval=1m").await;
    assert_eq!(status, 404);
}

#[tokio::test]
async fn the_stream_ticks_every_second_and_agrees_with_history() {
    let app = TestApp::new();
    let response = app
        .send(authorized(&app, "/v1/market/stream?instrument=SOL-PERP&interval=1m").await)
        .await;
    assert_eq!(response.status(), 200);
    assert_eq!(
        response.headers()["content-type"],
        "text/event-stream; charset=utf-8"
    );
    assert_eq!(
        response.headers()["cache-control"],
        "no-store, no-transform"
    );
    let (retry, updates) = events(response, 70).await;
    assert_eq!(retry, Some(2_000));
    assert_eq!(updates.len(), 70);
    assert!(updates.iter().all(|event| event["type"] == "update"));
    let ticks: Vec<i64> = updates
        .iter()
        .map(|event| event["ticker"]["time_ms"].as_i64().unwrap())
        .collect();
    assert!(ticks.windows(2).all(|pair| pair[1] - pair[0] == 1_000));

    // Exactly one minute boundary passed; the closed candle matches history.
    let closed: Vec<&Value> = updates
        .iter()
        .filter_map(|event| event.get("closed"))
        .collect();
    assert_eq!(closed.len(), 1);
    let (_, history) = get(
        &app,
        &format!(
            "/v1/market/candles?instrument=SOL-PERP&interval=1m&limit=1&before_ms={}",
            time(closed[0]) + 1
        ),
    )
    .await;
    assert_eq!(&history["candles"][0], closed[0]);
}

#[tokio::test]
async fn streams_are_bounded() {
    let app = TestApp::new();
    let response = app
        .send(authorized(&app, "/v1/market/stream?instrument=BTC-USDC&interval=1d").await)
        .await;
    let (_, updates) = events(response, usize::MAX).await;
    assert_eq!(updates.len(), MAX_STREAM_UPDATES);
}

const MARKET_PATHS: [&str; 3] = [
    "/v1/market/instruments",
    "/v1/market/candles?instrument=BTC-PERP&interval=1m",
    "/v1/market/stream?instrument=BTC-PERP&interval=1m",
];

#[tokio::test]
async fn market_routes_require_a_session() {
    let app = TestApp::new();
    for path in MARKET_PATHS {
        let (status, body) = app
            .request_json(Request::get(path).body(Body::empty()).unwrap())
            .await;
        assert_eq!(status, 401, "{path}");
        assert_eq!(body["error"]["code"], "unauthenticated");
        let (status, _) = app
            .request_json(
                Request::get(path)
                    .header("authorization", format!("Bearer {}", "a".repeat(43)))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await;
        assert_eq!(status, 401, "{path} with an unknown token");
    }
}

#[tokio::test]
async fn market_routes_are_unavailable_without_a_provider() {
    let app = TestApp::without_providers();
    for path in MARKET_PATHS {
        let (status, body) = app.request_json(authorized(&app, path).await).await;
        assert_eq!(status, 503, "{path}");
        assert_eq!(body["error"]["code"], "unavailable");
        assert_eq!(
            body["error"]["message"],
            "Market data is unavailable right now. Try again later."
        );
    }
    // Without auth services the session cannot be checked either.
    let response = router(AppState::unconfigured())
        .oneshot(Request::get(MARKET_PATHS[0]).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), 401);
}

#[tokio::test]
async fn a_market_without_a_logo_says_so_and_the_answer_keeps() {
    let app = TestApp::new();
    for market in ["BTC-PERP", "NOPE-PERP", "..%2F..%2Fsecret", "btc-perp"] {
        let path = format!("/v1/market/logos/{market}");
        let response = app.send(authorized(&app, &path).await).await;
        assert_eq!(response.status(), 404, "{market}");
        assert_eq!(response.headers()["cache-control"], LOGO_CACHE_CONTROL);
        let (_, body) = get(&app, &path).await;
        assert_eq!(body["error"]["code"], "unknown_logo");
    }
}

#[tokio::test]
async fn logos_are_served_as_images_only_to_signed_in_people() {
    let (app, market) = TestApp::scripted(100.0);
    let path = "/v1/market/logos/BTC-PERP";
    let anonymous = Request::get(path).body(Body::empty()).unwrap();
    assert_eq!(app.send(anonymous).await.status(), 401);

    let drawing = br#"<svg onload="alert(1)"><script>alert(1)</script><path d="M0 0"/></svg>"#;
    market.set_logo(LogoImage::parse(drawing));
    let response = app.send(authorized(&app, path).await).await;
    assert_eq!(response.status(), 200);
    let headers = response.headers();
    assert_eq!(headers["content-type"], "image/svg+xml");
    assert_eq!(headers["cache-control"], LOGO_CACHE_CONTROL);
    assert_eq!(headers["x-content-type-options"], "nosniff");
    assert_eq!(
        headers["content-security-policy"],
        LOGO_CONTENT_SECURITY_POLICY
    );
    let body = response.into_body().collect().await.unwrap().to_bytes();
    let body = std::str::from_utf8(&body).unwrap();
    assert!(body.ends_with(r#"><path d="M0 0"/></svg>"#) && !body.contains("alert"));

    // An outage is answered as one, and is not kept.
    market.set_unavailable(true);
    let response = app.send(authorized(&app, path).await).await;
    assert_eq!(response.status(), 503);
    assert!(!response.headers().contains_key("cache-control"));
}
