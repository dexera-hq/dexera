mod support;

use axum::{body::Body, http::Request};
use serde_json::{Value, json};
use support::TestApp;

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

/// An account with the wallets named, each read once. The wallets' ids come with its token.
async fn with_wallets(app: &TestApp, email: &str, names: &[&str]) -> (String, Vec<String>) {
    let token = app.sign_up(email).await;
    let mut ids = Vec::new();
    for name in names {
        ids.push(app.link(&token, name).await);
    }
    (token, ids)
}

#[tokio::test]
async fn linked_wallets_are_their_owners_alone() {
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
    // Another account neither sees them nor can name them; its own page is empty.
    let bob = app.sign_up("bob@example.com").await;
    assert!(read(&bob, "").await.1["current"].is_null());
    assert_eq!(read(&bob, &format!("?wallet={}", ids[0])).await.0, 404);
    let (eve, _) = with_wallets(&app, "eve@example.com", &["eve"]).await;
    assert_eq!(read(&eve, &format!("?wallet={}", ids[0])).await.0, 404);
    assert_eq!(read(&eve, "?wallet=nonsense").await.0, 400);
    // Nothing is left once they are disconnected.
    for id in &ids {
        app.authorized_json("DELETE", &format!("/v1/wallets/{id}"), &ada, None)
            .await;
    }
    assert!(read(&ada, "").await.1["current"].is_null());
}

#[tokio::test]
async fn an_account_without_wallets_has_an_empty_portfolio_with_mocks_or_without() {
    for app in [TestApp::new(), TestApp::without_providers()] {
        let token = app.sign_up("ada@example.com").await;
        let (status, body) = app.request_json(authorized("/v1/portfolio", &token)).await;
        assert_eq!(status, 200, "{body}");
        assert_eq!(body["source"], "hyperliquid");
        assert!(body["current"].is_null() && body["wallets"].is_null() && body["stats"].is_null());
        for list in ["curve", "trades", "positions", "movements", "assets"] {
            assert_eq!(body[list], json!([]), "{list}");
        }
    }
}
