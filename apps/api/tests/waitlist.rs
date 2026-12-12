mod support;

use std::time::Duration;

use axum::{body::Body, http::Request};
use dexera_api::{AppState, auth::CLIENT_HEADER, clock::Clock, limits::Exact, router};
use serde_json::{Value, json};
use support::TestApp;
use tower::ServiceExt;

const WAITLIST: &str = "/v1/waitlist";
const OFFICE: &str = "203.0.113.4";

async fn join_from(app: &TestApp, client: Option<&str>, email: &str) -> (u16, Value) {
    let mut request = Request::post(WAITLIST).header("content-type", "application/json");
    if let Some(client) = client {
        request = request.header(CLIENT_HEADER, client);
    }
    let body = Body::from(json!({ "email": email }).to_string());
    app.request_json(request.body(body).unwrap()).await
}

async fn join(app: &TestApp, email: &str) -> (u16, Value) {
    join_from(app, Some(OFFICE), email).await
}

fn listed(app: &TestApp) -> Vec<String> {
    let mut emails: Vec<String> = app
        .waitlist
        .emails()
        .iter()
        .map(|email| email.as_str().to_owned())
        .collect();
    emails.sort();
    emails
}

#[tokio::test]
async fn an_address_is_listed_once_as_the_api_parses_it() {
    let app = TestApp::new();
    assert_eq!(join(&app, "  Ada@Example.COM ").await.0, 204);
    assert_eq!(listed(&app), ["ada@example.com"]);
    // Again, from anywhere and however it is typed: the same answer and nothing new.
    assert_eq!(join(&app, "ada@example.com").await.0, 204);
    assert_eq!(
        join_from(&app, Some("198.51.100.7"), "ADA@example.com")
            .await
            .0,
        204
    );
    assert_eq!(listed(&app), ["ada@example.com"]);
}

#[tokio::test]
async fn malformed_requests_store_nothing() {
    let app = TestApp::new();
    let (status, body) = join(&app, "not-an-address").await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (400, &json!("invalid_email"))
    );
    for body in [
        json!({}),
        json!({ "email": 4 }),
        json!({ "email": "a@example.com", "x": 1 }),
    ] {
        let (status, answer) = app.post_json(WAITLIST, body).await;
        assert_eq!(status, 400, "{answer}");
        assert_eq!(answer["error"]["code"], "invalid_request");
    }
    assert!(listed(&app).is_empty());
}

#[tokio::test]
async fn a_network_asks_so_many_times_a_day() {
    let app = TestApp::new();
    let limit = Exact::JoinWaitlist.quota();
    const STEP: Duration = Duration::from_secs(600);
    for index in 0..limit.max {
        let (status, body) = join(&app, &format!("person_{index}@example.com")).await;
        assert_eq!(status, 204, "{body}");
        app.clock.advance(STEP);
    }
    let (status, body) = join(&app, "one_more@example.com").await;
    assert_eq!(status, 429, "{body}");
    assert_eq!(body["error"]["message"], Exact::JoinWaitlist.rule().message);
    let left = limit.per - STEP * limit.max;
    assert_eq!(body["error"]["retry_after_seconds"], left.as_secs());
    // A full network is refused for a listed address too, so a refusal says nothing of the list.
    assert_eq!(join(&app, "person_0@example.com").await.0, 429);
    // Another network is free to, and a request without one is not counted.
    assert_eq!(
        join_from(&app, Some("198.51.100.7"), "elsewhere@example.com")
            .await
            .0,
        204
    );
    assert_eq!(join_from(&app, None, "unknown@example.com").await.0, 204);
    // It works again exactly when the refusal said.
    app.clock.advance(left - Duration::from_secs(1));
    assert_eq!(join(&app, "one_more@example.com").await.0, 429);
    app.clock.advance(Duration::from_secs(1));
    assert_eq!(join(&app, "one_more@example.com").await.0, 204);
}

/// What is left of a network's allowance after asking for `target`, read as an attacker would:
/// fill all but one place, ask for the target, then ask for one more new address.
async fn answer_after(app: &TestApp, target: &str) -> u16 {
    for index in 0..Exact::JoinWaitlist.quota().max - 1 {
        assert_eq!(
            join(app, &format!("filler_{index}@example.com")).await.0,
            204
        );
    }
    assert_eq!(join(app, target).await.0, 204);
    join(app, "probe@example.com").await.0
}

#[tokio::test]
async fn the_allowance_left_says_nothing_about_the_list() {
    // Listed already, from another network.
    let listed_app = TestApp::new();
    assert_eq!(
        join_from(&listed_app, Some("198.51.100.7"), "ada@example.com")
            .await
            .0,
        204
    );
    let unlisted_app = TestApp::new();
    // A listed address costs a request like a new one, so both networks end up full.
    assert_eq!(answer_after(&listed_app, "ada@example.com").await, 429);
    assert_eq!(answer_after(&unlisted_app, "ada@example.com").await, 429);
}

#[tokio::test]
async fn the_cleanup_drops_counted_requests_and_keeps_the_list() {
    let app = TestApp::new();
    let limit = Exact::JoinWaitlist.quota();
    assert_eq!(join(&app, "ada@example.com").await.0, 204);
    app.clock.advance(limit.per + Duration::from_secs(1));
    dexera_api::waitlist::delete_stale(&*app.waitlist, app.clock.now())
        .await
        .unwrap();
    assert_eq!(listed(&app), ["ada@example.com"]);
    // The network's allowance is whole again.
    for index in 0..limit.max {
        assert_eq!(
            join(&app, &format!("person_{index}@example.com")).await.0,
            204
        );
    }
    assert_eq!(join(&app, "one_more@example.com").await.0, 429);
}

#[tokio::test]
async fn outages_answer_unavailable_and_recover() {
    let app = TestApp::new();
    app.waitlist.set_unavailable(true);
    let (status, body) = join(&app, "ada@example.com").await;
    assert_eq!(status, 503, "{body}");
    assert_eq!(
        body["error"]["message"],
        "The waitlist is unavailable right now. Try again later."
    );
    app.waitlist.set_unavailable(false);
    assert_eq!(join(&app, "ada@example.com").await.0, 204);

    let unconfigured = router(AppState::unconfigured());
    let request = Request::post(WAITLIST)
        .header("content-type", "application/json")
        .body(Body::from(
            json!({ "email": "ada@example.com" }).to_string(),
        ))
        .unwrap();
    assert_eq!(unconfigured.oneshot(request).await.unwrap().status(), 503);
}
