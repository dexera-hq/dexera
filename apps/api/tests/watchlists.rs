mod support;

use dexera_api::watchlists::{
    MAX_LISTS, MAX_MARKETS, MemoryWatchlistStore, WatchlistStore, Watchlists,
};
use serde_json::{Value, json};
use support::TestApp;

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
