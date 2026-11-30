//! The limits every route gets by default (ADR 0016).

mod support;

use std::{
    collections::{BTreeMap, BTreeSet},
    time::Duration,
};

use axum::{body::Body, http::Request};
use dexera_api::limits::{Action, Class, Exact, Limit, MAX_STREAMS, Policy};
use futures_util::{StreamExt, future::join_all};
use serde_json::{Value, json};
use support::TestApp;

const OFFICE: &str = "203.0.113.4";

fn request(method: &str, path: &str, token: Option<&str>, client: Option<&str>) -> Request<Body> {
    let mut request = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    if let Some(client) = client {
        request = request.header("x-dexera-client", client);
    }
    request.body(Body::empty()).unwrap()
}

/// How many of `count` requests were not refused by a limit.
async fn admitted(
    app: &TestApp,
    count: u32,
    method: &str,
    path: &str,
    token: Option<&str>,
    client: Option<&str>,
) -> u32 {
    let mut passed = 0;
    for _ in 0..count {
        passed += u32::from(
            app.send(request(method, path, token, client))
                .await
                .status()
                != 429,
        );
    }
    passed
}

fn burst(limit: impl Into<Limit>) -> u32 {
    limit
        .into()
        .rule()
        .quotas
        .iter()
        .map(|quota| quota.max)
        .min()
        .unwrap()
}

#[test]
fn every_documented_operation_has_a_limit_or_a_listed_exemption() {
    let document = serde_json::to_value(dexera_api::openapi()).unwrap();
    let mut documented = BTreeMap::new();
    for (path, item) in document["paths"].as_object().unwrap() {
        for (method, operation) in item.as_object().unwrap() {
            if !["get", "post", "put", "patch", "delete", "head", "options"]
                .contains(&method.as_str())
            {
                continue;
            }
            let limit = operation["x-dexera-limit"]
                .as_str()
                .unwrap_or_else(|| panic!("{method} {path} has no limit"));
            assert!(
                limit == "exempt" || operation["responses"]["429"].is_object(),
                "{method} {path} documents no 429"
            );
            documented.insert(
                format!("{} {path}", method.to_uppercase()),
                limit.to_owned(),
            );
        }
    }
    assert_eq!(documented.len(), dexera_api::policies().len());
    // An exemption is a decision: add one here only with its reason in `api!`.
    let exempt: BTreeSet<&str> = documented
        .iter()
        .filter(|(_, limit)| *limit == "exempt")
        .map(|(operation, _)| operation.as_str())
        .collect();
    assert_eq!(
        exempt,
        BTreeSet::from(["DELETE /v1/auth/session", "GET /healthz"])
    );
    for (_, _, policy) in dexera_api::policies() {
        if let Policy::Exempt(reason) = policy {
            assert!(reason.len() > 20, "an exemption says why");
        }
    }
    // Nothing that changes data is counted as a read, and every stream is a stream.
    for (operation, limit) in &documented {
        if !operation.starts_with("GET ") {
            assert!(
                !["read", "asset", "stream"].contains(&limit.as_str()),
                "{operation}"
            );
        }
        assert_eq!(
            operation.ends_with("/stream"),
            limit == "stream",
            "{operation}"
        );
    }
    // The table clients read is the one enforced.
    let table = &document["x-dexera"]["rate_limits"];
    assert_eq!(
        table["read"],
        json!({
            "message": Class::Read.rule().message,
            "quotas": [{ "max": 240, "seconds": 30 }]
        })
    );
}

#[tokio::test]
async fn every_class_is_enforced_by_the_router_and_recovers_when_it_says() {
    // Each class through a real route, whatever that route answers.
    let cases = [
        (Class::Read, "GET", "/v1/chat/rooms"),
        (Class::Asset, "GET", "/v1/market/logos/NOPE-PERP"),
        (Class::Write, "POST", "/v1/notifications/clear"),
        (Class::Post, "PUT", "/v1/chat/rooms/nope/typing"),
        (Class::Expensive, "GET", "/v1/market/candles"),
        (Class::Stream, "GET", "/v1/chat/rooms/nope/stream?after=0"),
        (Class::Auth, "POST", "/v1/auth/session"),
        (Class::Anonymous, "GET", "/readyz"),
    ];
    for (limit, method, path) in cases {
        let app = TestApp::new();
        let token = app.session_token().await;
        // The isolate learns whose session it is.
        app.send(request("GET", "/v1/auth/session", Some(&token), None))
            .await;
        let (token, client) = (Some(token.as_str()), Some(OFFICE));
        let max = burst(limit);
        assert_eq!(
            admitted(&app, max + 3, method, path, token, client).await,
            max,
            "{path}"
        );

        let refused = app.send(request(method, path, token, client)).await;
        assert_eq!(refused.status(), 429);
        let wait: u64 = refused.headers()["retry-after"]
            .to_str()
            .unwrap()
            .parse()
            .unwrap();
        let body = support::body_json(refused).await;
        assert_eq!(body["error"]["code"], "rate_limited");
        assert_eq!(body["error"]["retry_after_seconds"], wait);
        assert_eq!(body["error"]["message"], limit.rule().message);

        // Other classes go on, and so do sign out and health checks.
        let other = if limit == Class::Read {
            "/v1/market/logos/NOPE-PERP"
        } else {
            "/v1/alerts"
        };
        assert_ne!(
            app.send(request("GET", other, token, client))
                .await
                .status(),
            429
        );
        assert_eq!(
            app.send(request("GET", "/healthz", None, client))
                .await
                .status(),
            200
        );

        app.clock.advance(Duration::from_secs(wait));
        assert_ne!(
            app.send(request(method, path, token, client))
                .await
                .status(),
            429,
            "{path}"
        );
        assert_eq!(
            app.send(request("DELETE", "/v1/auth/session", token, client))
                .await
                .status(),
            204
        );
    }
}

#[tokio::test]
async fn parallel_requests_cannot_pass_a_class_together() {
    let app = TestApp::new();
    let token = app.session_token().await;
    app.send(request("GET", "/v1/auth/session", Some(&token), None))
        .await;
    let max = burst(Class::Write) as usize;
    let answers = join_all((0..max + 60).map(|_| {
        app.send(request(
            "POST",
            "/v1/notifications/clear",
            Some(&token),
            None,
        ))
    }))
    .await;
    let passed = answers
        .iter()
        .filter(|answer| answer.status() != 429)
        .count();
    assert_eq!(passed, max);
}

#[tokio::test]
async fn parallel_messages_cannot_pass_the_exact_limit_together() {
    let app = TestApp::new();
    let token = app.session_token().await;
    let (_, room) = app
        .authorized_json(
            "POST",
            "/v1/chat/rooms",
            &token,
            Some(json!({ "name": "Flood" })),
        )
        .await;
    let path = format!("/v1/chat/rooms/{}/messages", room["id"].as_str().unwrap());
    let answers = join_all((0..80).map(|index| {
        app.authorized_json(
            "POST",
            &path,
            &token,
            Some(json!({ "body": format!("m{index}") })),
        )
    }))
    .await;
    let posted = answers.iter().filter(|(status, _)| *status == 201).count();
    assert_eq!(posted, Exact::PostMessage.quota().max as usize);
    assert!(
        answers
            .iter()
            .all(|(status, _)| [201, 429].contains(status))
    );
}

#[tokio::test]
async fn accounts_on_one_network_do_not_share_an_allowance_and_sessions_of_one_do() {
    let app = TestApp::new();
    let alice = app.sign_up("alice@example.com").await;
    let bob = app.sign_up("bobby@example.com").await;
    app.clock.advance(Duration::from_secs(60));
    let again = app.sign_in_with_code("alice@example.com").await;
    for token in [&alice, &bob, &again] {
        app.send(request(
            "GET",
            "/v1/auth/session",
            Some(token),
            Some(OFFICE),
        ))
        .await;
    }
    let path = "/v1/alerts";
    admitted(&app, 300, "GET", path, Some(&alice), Some(OFFICE)).await;
    let limited = |token: String| {
        let request = request("GET", path, Some(&token), Some(OFFICE));
        let app = &app;
        async move { app.send(request).await.status() == 429 }
    };
    assert!(limited(alice).await);
    // Another session is the same account; a colleague at the same address is not.
    assert!(limited(again).await);
    assert!(!limited(bob).await);
}

#[tokio::test]
async fn made_up_sessions_run_out_per_network_before_reaching_storage() {
    let app = TestApp::new();
    let member = app.session_token().await;
    app.send(request("GET", "/v1/auth/session", Some(&member), None))
        .await;
    let max = burst(Action::Unverified);
    let mut passed = 0;
    for index in 0..max + 50 {
        let token = format!("{index:A>43}");
        let answer = app
            .send(request("GET", "/v1/alerts", Some(&token), Some(OFFICE)))
            .await;
        assert!([401, 429].contains(&answer.status().as_u16()));
        passed += u32::from(answer.status() == 401);
    }
    assert_eq!(passed, max);
    // Someone signed in at the same address, and everyone elsewhere, goes on.
    assert_eq!(
        admitted(&app, 5, "GET", "/v1/alerts", Some(&member), Some(OFFICE)).await,
        5
    );
    let made_up = "B".repeat(43);
    let elsewhere = request("GET", "/v1/alerts", Some(&made_up), Some("198.51.100.7"));
    assert_eq!(app.send(elsewhere).await.status(), 401);
}

#[tokio::test]
async fn networks_are_counted_apart_and_ipv6_by_prefix() {
    let app = TestApp::new();
    let path = "/v1/auth/session";
    admitted(&app, 100, "POST", path, None, Some("2001:db8:1:2::1")).await;
    let mut status = Vec::new();
    for client in ["2001:db8:1:2:ffff::9", "2001:db8:1:3::1", OFFICE] {
        status.push(
            app.send(request("POST", path, None, Some(client)))
                .await
                .status()
                .as_u16(),
        );
    }
    assert_eq!(status, [429, 400, 400]);
}

#[tokio::test]
async fn without_an_address_or_services_requests_go_on() {
    // A missing address must not put every visitor in one bucket.
    let app = TestApp::new();
    assert_eq!(admitted(&app, 200, "GET", "/readyz", None, None).await, 200);
    assert_eq!(
        admitted(&app, 200, "GET", "/readyz", None, Some("not-an-ip")).await,
        200
    );
    let unconfigured = dexera_api::router(dexera_api::AppState::unconfigured());
    use tower::ServiceExt;
    let answer = unconfigured
        .oneshot(request("GET", "/readyz", None, Some(OFFICE)))
        .await
        .unwrap();
    assert_eq!(answer.status(), 503);
}

/// The data events left in a stream.
async fn rest(body: Body) -> Vec<Value> {
    let mut text = String::new();
    let mut chunks = body.into_data_stream();
    while let Some(chunk) = chunks.next().await {
        text.push_str(std::str::from_utf8(&chunk.unwrap()).unwrap());
    }
    text.lines()
        .filter_map(|line| line.strip_prefix("data: "))
        .map(|json| serde_json::from_str(json).unwrap())
        .collect()
}

#[tokio::test]
async fn opening_one_stream_too_many_ends_the_oldest_and_says_so() {
    let app = TestApp::new();
    let token = app.session_token().await;
    let other = app.sign_up("someone@example.com").await;
    let open = |token: String| {
        let app = &app;
        async move {
            let answer = app
                .send(request("GET", "/v1/alerts/stream", Some(&token), None))
                .await;
            assert_eq!(answer.status(), 200);
            answer.into_body()
        }
    };
    let elses = open(other).await;
    let mut streams = Vec::new();
    for _ in 0..MAX_STREAMS {
        streams.push(open(token.clone()).await);
    }
    // Closing one and opening it again takes nobody's place, as often as it happens.
    for _ in 0..50 {
        drop(streams.pop());
        streams.push(open(token.clone()).await);
    }
    streams.push(open(token.clone()).await);

    let ended = rest(streams.remove(0)).await;
    assert_eq!(ended.len(), 1);
    assert_eq!(ended[0]["type"], "error");
    assert_eq!(ended[0]["error"]["code"], "rate_limited");
    assert_eq!(ended[0]["error"]["retry_after_seconds"], 20);
    // The newest goes on, and so does everyone else's.
    assert!(rest(streams.pop().unwrap()).await.len() > 1);
    assert!(rest(elses).await.len() > 1);
}

#[tokio::test]
async fn connections_that_died_unnoticed_never_cost_a_live_stream() {
    // This stream outlasts the test; those that poll D1 end within a minute by themselves.
    const STREAM: &str = "/v1/market/stream?instrument=BTC-PERP&interval=1m";
    // A runtime may stop polling a disconnected stream without dropping it.
    let app = TestApp::new();
    let token = app.session_token().await;
    let open = || async {
        app.send(request("GET", STREAM, Some(&token), None))
            .await
            .into_body()
    };
    let mut live = open().await.into_data_stream();
    live.next().await.unwrap().unwrap();
    let mut dead = Vec::new();
    for _ in 0..MAX_STREAMS + 10 {
        dead.push(open().await);
        app.clock.advance(Duration::from_secs(1));
        let update = live.next().await.expect("the live stream goes on").unwrap();
        assert!(!String::from_utf8_lossy(&update).contains("rate_limited"));
    }
}

#[tokio::test]
async fn heavy_normal_use_meets_no_limit() {
    // An hour of a busy evening, in a script: twenty tabs restored at once, each then refreshing
    // prices every five seconds, with a message every four seconds, its typing marks, reactions,
    // edits, chart paging, alerts and notifications on top.
    let app = TestApp::new();
    let token = app.session_token().await;
    let token = token.as_str();
    let (_, room) = app
        .authorized_json(
            "POST",
            "/v1/chat/rooms",
            token,
            Some(json!({ "name": "Evening" })),
        )
        .await;
    let room = format!("/v1/chat/rooms/{}", room["id"].as_str().unwrap());
    let refused = std::sync::Mutex::new(Vec::new());
    let send = |method: &'static str, path: String, body: Option<Value>| {
        let (app, refused) = (&app, &refused);
        async move {
            let (status, answer) = app.authorized_json(method, &path, token, body).await;
            if status == 429 {
                refused.lock().unwrap().push(format!("{method} {path}"));
            }
            answer
        }
    };
    for _ in 0..20 {
        for path in [
            "/v1/auth/session",
            "/v1/alerts",
            "/v1/notifications",
            "/v1/watchlists",
            "/v1/market/instruments",
            "/v1/chat/rooms",
        ] {
            send("GET", path.into(), None).await;
        }
        send("GET", format!("{room}/messages"), None).await;
        send(
            "GET",
            "/v1/market/candles?instrument=BTC-PERP&interval=1h&limit=5".into(),
            None,
        )
        .await;
        for path in [
            "/v1/alerts/stream".to_owned(),
            format!("{room}/stream?after=0"),
            "/v1/market/stream?instrument=BTC-PERP&interval=1h".to_owned(),
            "/v1/watchlists/stream?list=favorites".to_owned(),
        ] {
            let answer = app.send(request("GET", &path, Some(token), None)).await;
            assert_eq!(answer.status(), 200, "{path}");
        }
    }
    for second in 0..3_600_u32 {
        app.clock.advance(Duration::from_secs(1));
        if second % 100 == 0 {
            for _ in 0..20 {
                let path = "/v1/watchlists/stream?list=favorites";
                let answer = app.send(request("GET", path, Some(token), None)).await;
                assert_eq!(answer.status(), 200, "{second}");
            }
        }
        // Streams end by themselves and reopen: four a minute in each tab.
        if second % 15 == 0 {
            for _ in 0..20 {
                let path = "/v1/alerts/stream";
                let answer = app.send(request("GET", path, Some(token), None)).await;
                assert_eq!(answer.status(), 200, "{second}");
            }
        }
        if second % 3 == 0 {
            send("PUT", format!("{room}/typing"), None).await;
        }
        if second % 4 == 0 {
            let body = Some(json!({ "body": format!("Message {second} @bob_smith") }));
            let message = send("POST", format!("{room}/messages"), body).await;
            let path = format!("{room}/messages/{}", message["id"]);
            if second % 8 == 0 {
                send("PUT", format!("{path}/reactions/fire"), None).await;
            }
            if second % 40 == 0 {
                send("PATCH", path, Some(json!({ "body": "Reworded" }))).await;
            }
        }
        if second % 60 == 0 {
            // A minute's page of chart history, and a few alerts and notifications put away.
            for _ in 0..10 {
                let path = "/v1/market/candles?instrument=BTC-PERP&interval=1h&limit=5";
                send("GET", path.into(), None).await;
            }
            for _ in 0..5 {
                send(
                    "POST",
                    "/v1/alerts/delete".into(),
                    Some(json!({ "alerts": [] })),
                )
                .await;
            }
        }
    }
    let refused = refused.into_inner().unwrap();
    assert!(
        refused.is_empty(),
        "{} refusals, first {:?}",
        refused.len(),
        refused.first()
    );
}
