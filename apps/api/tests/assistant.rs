mod support;

use axum::{body::Body, http::Request};
use dexera_api::{
    AppState,
    assistant::{MAX_MESSAGE_CHARS, MAX_MESSAGES},
    router,
};
use serde_json::{Value, json};
use support::{TestApp, events};
use tower::ServiceExt;

fn ask(token: Option<&str>, body: &Value) -> Request<Body> {
    let mut request =
        Request::post("/v1/assistant/replies").header("content-type", "application/json");
    if let Some(token) = token {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    request.body(Body::from(body.to_string())).unwrap()
}

fn question(text: &str) -> Value {
    json!({
        "messages": [{ "role": "user", "content": text }],
        "context": { "instrument": "BTC-PERP", "interval": "1h" }
    })
}

/// Sends a question and returns the reply's citations, text and final event.
async fn reply(app: &TestApp, token: &str, body: &Value) -> (Vec<Value>, String, Value) {
    let response = app.send(ask(Some(token), body)).await;
    assert_eq!(response.status(), 200);
    let (_, events) = events(response, usize::MAX).await;
    let citations = events
        .iter()
        .filter(|event| event["type"] == "citation")
        .map(|event| event["citation"].clone())
        .collect();
    let text = events
        .iter()
        .filter(|event| event["type"] == "delta")
        .map(|event| event["text"].as_str().unwrap())
        .collect();
    (citations, text, events.last().unwrap().clone())
}

#[tokio::test]
async fn replies_cite_every_reference_and_end_with_done() {
    let app = TestApp::new();
    let token = app.sign_up("reader@example.com").await;
    for prompt in [
        "Summarize the market",
        "Any news?",
        "How volatile is it?",
        "Where are the levels?",
    ] {
        let (citations, text, last) = reply(&app, &token, &question(prompt)).await;
        assert_eq!(last, json!({ "type": "done" }), "{prompt}");
        assert!(text.contains("[1]"), "{prompt}: {text}");
        for (index, citation) in citations.iter().enumerate() {
            assert_eq!(citation["id"], index + 1);
            assert!(
                text.contains(&format!("[{}]", index + 1)),
                "{prompt}: unused citation"
            );
        }
        for reference in 1..=9 {
            if text.contains(&format!("[{reference}]")) {
                assert!(
                    reference <= citations.len(),
                    "{prompt}: [{reference}] has no citation"
                );
            }
        }
        assert_eq!(citations[0]["source"], "Simulated market data");
    }
}

#[tokio::test]
async fn replies_reason_and_call_tools_before_answering() {
    let app = TestApp::new();
    let token = app.sign_up("thinker@example.com").await;
    let response = app.send(ask(Some(&token), &question("Any news?"))).await;
    let (_, events) = events(response, usize::MAX).await;
    let kinds: Vec<&str> = events
        .iter()
        .map(|event| event["type"].as_str().unwrap())
        .collect();
    let first = |kind: &str| kinds.iter().position(|item| *item == kind).unwrap();
    let last = |kind: &str| kinds.iter().rposition(|item| *item == kind).unwrap();
    assert_eq!(kinds[0], "reasoning");
    assert!(first("tool_started") > first("reasoning"));
    assert!(last("tool_finished") < first("citation"));
    assert!(last("reasoning") < first("citation"));
    assert!(last("citation") < first("delta"));

    // Every call finishes, in order, and the news question searches headlines first.
    let started: Vec<&Value> = events
        .iter()
        .filter(|event| event["type"] == "tool_started")
        .map(|event| &event["tool"])
        .collect();
    let finished: Vec<&Value> = events
        .iter()
        .filter(|event| event["type"] == "tool_finished")
        .collect();
    assert_eq!(started.len(), 3);
    assert_eq!(started[0]["name"], "news_search");
    for (call, end) in started.iter().zip(&finished) {
        assert_eq!(call["id"], end["id"]);
        assert_eq!(end["status"], "completed");
        assert!(!end["summary"].as_str().unwrap().is_empty());
    }
    let reasoning: String = events
        .iter()
        .filter(|event| event["type"] == "reasoning")
        .map(|event| event["text"].as_str().unwrap())
        .collect();
    assert!(reasoning.contains("headlines"), "{reasoning}");
    assert!(
        !reasoning.contains('['),
        "reasoning is never cited: {reasoning}"
    );
}

#[tokio::test]
async fn signal_requests_are_declined_with_evidence() {
    let app = TestApp::new();
    let token = app.sign_up("trader@example.com").await;
    let (citations, text, _) = reply(&app, &token, &question("Should I buy now?")).await;
    assert!(text.starts_with("I can't tell you whether to buy or sell."));
    assert!(citations.iter().any(|citation| citation["kind"] == "news"));
}

#[tokio::test]
async fn attached_account_data_is_read_and_cited_after_the_market() {
    let app = TestApp::new();
    let token = app.sign_up("holder@example.com").await;
    app.link(&token, "Dexera development wallet 1").await;
    let mut body = question("Summarize the market");
    body["attachments"] = json!(["portfolio", "latest_trade"]);
    let response = app.send(ask(Some(&token), &body)).await;
    let (_, events) = events(response, usize::MAX).await;
    let reads: Vec<&str> = events
        .iter()
        .filter(|event| event["type"] == "tool_started" && event["tool"]["name"] == "account_data")
        .map(|event| event["tool"]["label"].as_str().unwrap())
        .collect();
    assert_eq!(
        reads,
        ["Reading your portfolio", "Reading your latest trade"]
    );

    let (citations, text, last) = reply(&app, &token, &body).await;
    assert_eq!(last, json!({ "type": "done" }));
    let account: Vec<&Value> = citations
        .iter()
        .filter(|citation| citation["kind"] == "account")
        .collect();
    assert_eq!(account.len(), 2);
    assert_eq!(account[0]["title"], "Your portfolio");
    assert_eq!(account[0]["source"], "Simulated account");
    for citation in &account {
        let id = citation["id"].as_u64().unwrap();
        assert!(text.contains(&format!("[{id}]")), "{text}");
    }
    assert!(text.contains("From what you attached:"), "{text}");
    assert!(text.contains("Your portfolio equity is $"), "{text}");
    // Historical executions stay immutable while portfolio marks move. Another account
    // has its own latest execution.
    let holdings = |text: &str| -> Vec<String> {
        text.lines()
            .filter(|line| line.starts_with("- Your latest trade"))
            .map(|line| line.split(';').next().unwrap().to_owned())
            .collect()
    };
    assert_eq!(holdings(&text).len(), 1, "{text}");
    let (_, again, _) = reply(&app, &token, &body).await;
    assert_eq!(holdings(&again), holdings(&text));
    // Before a demo wallet is connected there is nothing of an account to read, orders included.
    let other = app.sign_up("neighbour@example.com").await;
    body["attachments"] = json!(["portfolio", "open_orders"]);
    let (_, text, _) = reply(&app, &other, &body).await;
    assert!(
        text.contains("Connect a demo wallet to let me read your portfolio"),
        "{text}"
    );
    assert!(
        text.contains("Connect a demo wallet to let me read your open orders"),
        "{text}"
    );
    // Another wallet is nothing Era reads, even in local development.
    app.link(&other, "ada").await;
    let (_, text, _) = reply(&app, &other, &body).await;
    assert!(!text.contains("equity"), "{text}");
}

#[tokio::test]
async fn the_assistant_requires_a_session() {
    let app = TestApp::new();
    let (status, body) = app.request_json(ask(None, &question("Hi"))).await;
    assert_eq!(status, 401);
    assert_eq!(body["error"]["code"], "unauthenticated");
    let (status, _) = app
        .request_json(ask(Some("not-a-token"), &question("Hi")))
        .await;
    assert_eq!(status, 401);
}

#[tokio::test]
async fn malformed_conversations_are_rejected() {
    let app = TestApp::new();
    let token = app.sign_up("strict@example.com").await;
    let message = json!({ "role": "user", "content": "x".repeat(MAX_MESSAGE_CHARS) });
    let cases = [
        json!({ "messages": [], "context": { "instrument": "BTC-PERP", "interval": "1h" } }),
        json!({
            "messages": [{ "role": "assistant", "content": "Hello" }],
            "context": { "instrument": "BTC-PERP", "interval": "1h" }
        }),
        json!({
            "messages": [{ "role": "user", "content": "x".repeat(MAX_MESSAGE_CHARS + 1) }],
            "context": { "instrument": "BTC-PERP", "interval": "1h" }
        }),
        json!({
            "messages": vec![message; MAX_MESSAGES + 1],
            "context": { "instrument": "BTC-PERP", "interval": "1h" }
        }),
        json!({
            "messages": [{ "role": "user", "content": "Hi" }],
            "context": { "instrument": "BTC-PERP", "interval": "2h" }
        }),
        json!({
            "messages": [{ "role": "user", "content": "Hi" }],
            "context": { "instrument": "BTC-PERP", "interval": "1h" },
            "attachments": ["portfolio", "portfolio"]
        }),
        json!({
            "messages": [{ "role": "user", "content": "Hi" }],
            "context": { "instrument": "BTC-PERP", "interval": "1h" },
            "attachments": ["wallet_keys"]
        }),
    ];
    for body in cases {
        let (status, error) = app.request_json(ask(Some(&token), &body)).await;
        assert_eq!(status, 400, "{body}");
        assert_eq!(error["error"]["code"], "invalid_request");
    }
    let unknown = json!({
        "messages": [{ "role": "user", "content": "Hi" }],
        "context": { "instrument": "XYZ-PERP", "interval": "1h" }
    });
    let (status, error) = app.request_json(ask(Some(&token), &unknown)).await;
    assert_eq!(status, 404);
    assert_eq!(error["error"]["code"], "unknown_instrument");
}

#[tokio::test]
async fn the_assistant_is_unavailable_without_a_provider() {
    let app = TestApp::without_providers();
    let token = app.sign_up("early@example.com").await;
    let (status, body) = app.request_json(ask(Some(&token), &question("Hi"))).await;
    assert_eq!(status, 503);
    assert_eq!(
        body["error"]["message"],
        "Era is unavailable right now. Try again later."
    );
    // Without auth services the session cannot be checked either.
    let response = router(AppState::unconfigured())
        .oneshot(ask(Some(&token), &question("Hi")))
        .await
        .unwrap();
    assert_eq!(response.status(), 503);
}
