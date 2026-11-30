mod support;

use std::time::Duration;

use axum::{
    body::Body,
    http::{Request, Response},
};
use dexera_api::watchlists::{
    MAX_LISTS, MAX_MARKETS, MAX_READS, MemoryWatchlistStore, PRICE_POLL, SHORTEST_BLIND_STREAM,
    SHORTEST_STREAM, WatchlistStore, Watchlists,
};
use dexera_api::{clock::Clock, plan};
use serde_json::{Value, json};
use support::{LiveStream, TestApp};

const LIST: &str = "10000000-0000-4000-8000-000000000001";

fn document() -> Value {
    json!({"revision":0,"lists":[
        {"id":"favorites","name":"Favorites","instruments":["BTC-PERP"]},
        {"id":LIST,"name":"Research","instruments":["ETH-PERP"]}
    ]})
}

#[tokio::test]
async fn lists_persist_rename_remove_and_stay_scoped_to_the_session_owner() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bob@example.com").await;
    let (status, empty) = app
        .authorized_json("GET", "/v1/watchlists", &alice, None)
        .await;
    assert_eq!(status, 200);
    assert_eq!(
        empty,
        json!({"revision":0,"lists":[{"id":"favorites","name":"Favorites","instruments":[]}]})
    );
    let (status, mut saved) = app
        .authorized_json("PUT", "/v1/watchlists", &alice, Some(document()))
        .await;
    assert_eq!(status, 200, "{saved}");
    assert_eq!(saved["revision"], 1);
    assert_eq!(
        app.authorized_json("GET", "/v1/watchlists", &bob, None)
            .await
            .1,
        empty
    );
    assert_eq!(
        app.authorized_json("GET", "/v1/watchlists", &alice, None)
            .await
            .1,
        saved
    );
    saved["lists"][1]["name"] = json!("Long term");
    saved["lists"][0]["instruments"] = json!([]);
    let (status, mut saved) = app
        .authorized_json("PUT", "/v1/watchlists", &alice, Some(saved))
        .await;
    assert_eq!(status, 200);
    assert_eq!(saved["revision"], 2);
    saved["lists"].as_array_mut().unwrap().pop();
    assert_eq!(
        app.authorized_json("PUT", "/v1/watchlists", &alice, Some(saved))
            .await
            .0,
        200
    );
    let quotes = format!("/v1/watchlists/quotes?list={LIST}");
    assert_eq!(app.authorized_json("GET", &quotes, &bob, None).await.0, 404);
    assert_eq!(
        app.authorized_json("GET", &quotes, &alice, None).await.0,
        404
    );
}

#[tokio::test]
async fn stale_edits_conflict_and_no_op_saves_do_not_advance_revision() {
    let app = TestApp::new();
    let token = app.session_token().await;
    let (_, saved) = app
        .authorized_json("PUT", "/v1/watchlists", &token, Some(document()))
        .await;
    assert_eq!(
        app.authorized_json("PUT", "/v1/watchlists", &token, Some(document()))
            .await
            .0,
        409
    );
    assert_eq!(
        app.authorized_json("PUT", "/v1/watchlists", &token, Some(saved.clone()))
            .await
            .1,
        saved
    );
    // The store's atomic compare, including two first writes, has the same semantics in D1.
    let store = MemoryWatchlistStore::default();
    let owner = dexera_api::store::AccountId::new();
    let next = Watchlists {
        revision: 1,
        ..Watchlists::default()
    };
    let (first, second) = tokio::join!(
        store.replace(owner, 0, &next),
        store.replace(owner, 0, &next)
    );
    assert_ne!(first.unwrap(), second.unwrap());
    assert!(!store.replace(owner, 0, &next).await.unwrap());
}

#[tokio::test]
async fn invalid_names_ids_duplicates_limits_unknown_markets_and_extra_fields_are_refused() {
    let app = TestApp::new();
    let token = app.session_token().await;
    let mut cases = Vec::new();
    for name in ["", " Research", "line\nbreak", &"x".repeat(41), "favorites"] {
        let mut doc = document();
        doc["lists"][1]["name"] = json!(name);
        cases.push(doc);
    }
    for id in ["favorites", "bad", "10000000000040008000000000000001"] {
        let mut doc = document();
        doc["lists"][1]["id"] = json!(id);
        cases.push(doc);
    }
    let mut doc = document();
    doc["lists"][0]["name"] = json!("Renamed");
    cases.push(doc);
    let mut doc = document();
    doc["lists"][0]["instruments"] = json!(["BTC-PERP", "BTC-PERP"]);
    cases.push(doc);
    let mut doc = document();
    doc["lists"][0]["instruments"] = json!(vec!["BTC-PERP"; MAX_MARKETS + 1]);
    cases.push(doc);
    let mut doc = document();
    doc["lists"] = json!(vec![doc["lists"][0].clone(); MAX_LISTS + 1]);
    cases.push(doc);
    let mut doc = document();
    doc["lists"] = json!([]);
    cases.push(doc);
    let mut doc = document();
    doc["owner_id"] = json!("someone else");
    cases.push(doc);
    let mut doc = document();
    doc["revision"] = json!(-1);
    cases.push(doc);
    for doc in cases {
        let (status, error) = app
            .authorized_json("PUT", "/v1/watchlists", &token, Some(doc.clone()))
            .await;
        assert_eq!(status, 400, "{doc}: {error}");
    }
    let mut doc = document();
    doc["lists"][0]["instruments"] = json!(["ZZTEST-PERP"]);
    assert_eq!(
        app.authorized_json("PUT", "/v1/watchlists", &token, Some(doc))
            .await
            .0,
        404
    );
    assert_eq!(
        app.authorized_json("GET", "/v1/watchlists", &token, None)
            .await
            .1["revision"],
        0
    );
}

#[tokio::test]
async fn prices_use_the_market_provider_and_missing_prices_are_never_zero() {
    let (app, market) = TestApp::scripted(125.0);
    let token = app.session_token().await;
    let mut doc = document();
    doc["lists"].as_array_mut().unwrap().pop();
    assert_eq!(
        app.authorized_json("PUT", "/v1/watchlists", &token, Some(doc))
            .await
            .0,
        200
    );
    let path = "/v1/watchlists/quotes?list=favorites";
    let (status, prices) = app.authorized_json("GET", path, &token, None).await;
    assert_eq!(status, 200);
    assert_eq!(prices["quotes"][0]["last"], 125.0);
    assert_eq!(prices["quotes"][0]["change_24h"], 0.25);
    market.set_unavailable(true);
    let (status, missing) = app.authorized_json("GET", path, &token, None).await;
    assert_eq!(status, 200);
    assert_eq!(missing["quotes"], json!([]));
    assert_eq!(
        app.authorized_json("GET", "/v1/watchlists", &token, None)
            .await
            .1["revision"],
        1
    );
}

#[tokio::test]
async fn authentication_and_outages_preserve_saved_lists() {
    let app = TestApp::new();
    assert_eq!(
        app.authorized_json("GET", "/v1/watchlists", "", None)
            .await
            .0,
        401
    );
    assert_eq!(
        app.authorized_json("PUT", "/v1/watchlists", "", Some(document()))
            .await
            .0,
        401
    );
    assert_eq!(
        app.authorized_json("GET", "/v1/watchlists/quotes?list=favorites", "", None)
            .await
            .0,
        401
    );
    let token = app.session_token().await;
    for path in [
        "/v1/watchlists/quotes",
        "/v1/watchlists/quotes?list=favorites&extra=1",
        "/v1/watchlists/quotes?list=favorites&list=another",
    ] {
        let (status, body) = app.authorized_json("GET", path, &token, None).await;
        assert_eq!(status, 400);
        assert_eq!(body["error"]["code"], "invalid_request");
    }
    let (_, saved) = app
        .authorized_json("PUT", "/v1/watchlists", &token, Some(document()))
        .await;
    app.watchlists.set_unavailable(true);
    assert_eq!(
        app.authorized_json("GET", "/v1/watchlists", &token, None)
            .await
            .0,
        503
    );
    assert_eq!(
        app.authorized_json("PUT", "/v1/watchlists", &token, Some(saved.clone()))
            .await
            .0,
        503
    );
    app.watchlists.set_unavailable(false);
    assert_eq!(
        app.authorized_json("GET", "/v1/watchlists", &token, None)
            .await
            .1,
        saved
    );
    let no_market = TestApp::without_providers();
    let token = no_market.session_token().await;
    assert_eq!(
        no_market
            .authorized_json("GET", "/v1/watchlists", &token, None)
            .await
            .0,
        200
    );
    assert_eq!(
        no_market
            .authorized_json("GET", "/v1/watchlists/quotes?list=favorites", &token, None)
            .await
            .0,
        503
    );
}

const STREAM: &str = "/v1/watchlists/stream?list=favorites";

async fn open(app: &TestApp, token: &str, path: &str) -> Response<Body> {
    let request = Request::get(path)
        .header("authorization", format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    app.send(request).await
}

async fn save(app: &TestApp, token: &str) {
    let mut doc = document();
    doc["lists"].as_array_mut().unwrap().pop();
    let saved = app.authorized_json("PUT", "/v1/watchlists", token, Some(doc));
    assert_eq!(saved.await.0, 200);
}

/// Every event until the stream ends, with the time since `since` each was sent at.
async fn all(app: &TestApp, response: Response<Body>) -> Vec<(Duration, Value)> {
    let since = app.clock.now();
    let mut stream = LiveStream::new(response);
    let mut events = Vec::new();
    while let Some(event) = stream.next().await {
        events.push((since.until(app.clock.now()), event));
    }
    events
}

#[tokio::test]
async fn a_stream_sends_fresh_prices_every_five_seconds_and_ends_as_the_next_are_due() {
    let (app, market) = TestApp::scripted(125.0);
    let token = app.session_token().await;
    save(&app, &token).await;
    let loads = app.watchlists.loads();
    let opened = app.clock.now();
    market.set(PRICE_POLL, 130.0);
    let response = open(&app, &token, STREAM).await;
    assert_eq!(response.status(), 200);
    let events = all(&app, response).await;
    // The list is read once, however many prices are sent.
    assert_eq!(app.watchlists.loads() - loads, 1);
    assert_eq!(events.len(), MAX_READS);
    for (index, (at, event)) in events.iter().enumerate() {
        assert_eq!(*at, PRICE_POLL * u32::try_from(index).unwrap());
        assert_eq!(event["type"], "quotes");
        assert_eq!(
            event["quotes"][0]["last"],
            if index == 0 { 125.0 } else { 130.0 }
        );
        assert_eq!(event["quotes"][0]["time_ms"], json!(opened + *at));
    }
    // Reopened at once, its first prices come when the ended one's next would have.
    let lasted = opened.until(app.clock.now());
    assert_eq!(lasted, PRICE_POLL * u32::try_from(MAX_READS).unwrap());
    assert_eq!(lasted, SHORTEST_STREAM);
}

#[tokio::test]
async fn a_stream_without_prices_stays_within_the_plan_and_recovers() {
    let (app, market) = TestApp::scripted(125.0);
    let token = app.session_token().await;
    save(&app, &token).await;
    market.set_unavailable(true);
    let opened = app.clock.now();
    let events = all(&app, open(&app, &token, STREAM).await).await;
    assert!(events.iter().all(|(_, event)| event["quotes"] == json!([])));
    assert_eq!(opened.until(app.clock.now()), SHORTEST_BLIND_STREAM);
    // Each may take two requests for the prices' statistics, two for the catalog and one for mids.
    assert!(events.len() * 5 <= plan::FETCHES_PER_INVOCATION as usize);

    let mut stream = LiveStream::new(open(&app, &token, STREAM).await);
    assert_eq!(stream.next().await.unwrap()["quotes"], json!([]));
    market.set_unavailable(false);
    assert_eq!(stream.next().await.unwrap()["quotes"][0]["last"], 125.0);
}

#[tokio::test]
async fn a_stream_belongs_to_its_session_and_ends_with_it() {
    let (app, _) = TestApp::scripted(125.0);
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bob@example.com").await;
    let (status, _) = app
        .authorized_json(
            "PUT",
            "/v1/watchlists",
            &alice,
            Some(json!({"revision":0,"lists":[
                {"id":"favorites","name":"Favorites","instruments":["BTC-PERP"]},
                {"id":LIST,"name":"Research","instruments":["BTC-PERP"]}
            ]})),
        )
        .await;
    assert_eq!(status, 200);
    let research = format!("/v1/watchlists/stream?list={LIST}");
    assert_eq!(open(&app, &alice, &research).await.status(), 200);
    assert_eq!(open(&app, &bob, &research).await.status(), 404);
    // The same id names each person's own Favorites.
    let mut favorites = LiveStream::new(open(&app, &bob, STREAM).await);
    assert_eq!(favorites.next().await.unwrap()["quotes"], json!([]));
    assert_eq!(open(&app, "", STREAM).await.status(), 401);
    for query in ["", "?list=favorites&extra=1", "?list=a&list=b"] {
        let path = format!("/v1/watchlists/stream{query}");
        assert_eq!(open(&app, &alice, &path).await.status(), 400, "{query}");
    }
    let long = format!("/v1/watchlists/stream?list={}", "x".repeat(37));
    assert_eq!(open(&app, &alice, &long).await.status(), 400);

    let mut stream = LiveStream::new(open(&app, &alice, STREAM).await);
    assert!(stream.next().await.is_some());
    let ended = app.clock.now();
    let left = app.authorized_json("DELETE", "/v1/auth/session", &alice, None);
    assert_eq!(left.await.0, 204);
    while stream.next().await.is_some() {}
    assert!(ended.until(app.clock.now()) <= Duration::from_secs(15));
    assert_eq!(open(&app, &alice, STREAM).await.status(), 401);
}

#[tokio::test]
async fn a_stream_is_refused_while_its_list_or_prices_have_no_source() {
    let app = TestApp::new();
    let token = app.session_token().await;
    app.watchlists.set_unavailable(true);
    assert_eq!(open(&app, &token, STREAM).await.status(), 503);
    let app = TestApp::without_providers();
    let token = app.session_token().await;
    assert_eq!(open(&app, &token, STREAM).await.status(), 503);
}
