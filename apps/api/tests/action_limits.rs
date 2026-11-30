//! The limits of single actions, on top of each route's class (ADR 0016).

mod support;

use std::time::Duration;

use axum::{body::Body, http::Request};
use dexera_api::{
    chat::MIN_REPEATED_CHARS,
    limits::{Limit, Mechanism},
};
use futures_util::future::join_all;
use serde_json::{Value, json};
use support::{PASSWORD, TestApp};

const ROOMS: &str = "/v1/chat/rooms";

async fn say(app: &TestApp, token: &str, room: &str, body: &str) -> (u16, Value) {
    let path = format!("{room}/messages");
    app.authorized_json("POST", &path, token, Some(json!({ "body": body })))
        .await
}

async fn room(app: &TestApp, token: &str, name: &str) -> String {
    let (status, room) = app
        .authorized_json("POST", ROOMS, token, Some(json!({ "name": name })))
        .await;
    assert_eq!(status, 201, "{room}");
    format!("{ROOMS}/{}", room["id"].as_str().unwrap())
}

fn burst(limit: Limit) -> u32 {
    assert_eq!(limit.rule().mechanism, Mechanism::Memory);
    limit.rule().quotas[0].max
}

fn wait(body: &Value) -> Duration {
    Duration::from_secs(
        body["error"]["retry_after_seconds"]
            .as_u64()
            .unwrap_or_else(|| panic!("a limit says when it ends: {body}")),
    )
}

/// Sends the request until `limit` refuses it: exactly at its burst, with its message. Another
/// account is untouched, and the wait it names is enough.
async fn meets(
    app: &TestApp,
    limit: Limit,
    (ada, bob): (&str, &str),
    method: &str,
    path: &str,
    body: impl Fn(u32) -> Option<Value>,
) {
    let burst = burst(limit);
    for index in 0..burst {
        let (status, answer) = app.authorized_json(method, path, ada, body(index)).await;
        assert_ne!(status, 429, "{limit:?} {index} {answer}");
    }
    let (status, answer) = app.authorized_json(method, path, ada, body(burst)).await;
    assert_eq!(status, 429, "{limit:?}");
    assert_eq!(answer["error"]["message"], limit.rule().message);
    let (status, _) = app.authorized_json(method, path, bob, body(0)).await;
    assert_ne!(status, 429, "{limit:?} reached another account");
    app.clock.advance(wait(&answer));
    let (status, answer) = app.authorized_json(method, path, ada, body(burst)).await;
    assert_ne!(status, 429, "{limit:?} {answer}");
}

#[tokio::test]
async fn each_action_has_its_burst_recovers_and_is_the_accounts_own() {
    let app = TestApp::new();
    let ada = app.sign_up("ada@example.com").await;
    let bob = app.sign_up("bob@example.com").await;
    let people = (ada.as_str(), bob.as_str());
    let hall = room(&app, &ada, "Hall").await;
    let (_, message) = say(&app, &ada, &hall, "hello").await;
    let message = format!("{hall}/messages/{}", message["id"]);

    let rest = Duration::from_secs(3_600);
    meets(&app, Limit::EditMessage, people, "PATCH", &message, |n| {
        Some(json!({ "body": format!("edit {n}") }))
    })
    .await;
    let reaction = format!("{message}/reactions/fire");
    app.clock.advance(rest);
    meets(&app, Limit::React, people, "PUT", &reaction, |_| None).await;
    app.clock.advance(rest);
    let typing = format!("{hall}/typing");
    meets(&app, Limit::Typing, people, "PUT", &typing, |_| None).await;
    app.clock.advance(rest);
    // Creating and deleting over and over gets around the rooms an account may own.
    for index in 1..=burst(Limit::CreateRoom) {
        let name = json!({ "name": format!("Room {index}") });
        let (status, made) = app.authorized_json("POST", ROOMS, &ada, Some(name)).await;
        assert_eq!(status, 201, "{index} {made}");
        let path = format!("{ROOMS}/{}", made["id"].as_str().unwrap());
        assert_eq!(
            app.authorized_json("DELETE", &path, &ada, None).await.0,
            204
        );
    }
    let one_more = Some(json!({ "name": "One more" }));
    let (status, _) = app
        .authorized_json("POST", ROOMS, &ada, one_more.clone())
        .await;
    assert_eq!(status, 429);
    let (status, _) = app.authorized_json("POST", ROOMS, &bob, one_more).await;
    assert_eq!(status, 201);
    app.clock.advance(rest);
    let alert = json!({
        "instrument": "BTC-PERP", "metric": "price", "condition": "crossing",
        "level": 1.0, "frequency": "once"
    });
    let (status, saved) = app
        .authorized_json("POST", "/v1/alerts", &ada, Some(alert.clone()))
        .await;
    assert_eq!(status, 201, "{saved}");
    let path = format!("/v1/alerts/{}", saved["id"].as_str().unwrap());
    app.clock.advance(rest);
    // The whole burst, then, faster than the class that also counts them.
    let restart = format!("{path}/restart");
    let edit = |_| Some(alert.clone());
    let limit = Limit::SaveAlert;
    for index in 0..burst(limit) {
        let (method, path, body) = if index % 2 == 0 {
            ("PUT", &path, edit(0))
        } else {
            ("POST", &restart, None)
        };
        let (status, _) = app.authorized_json(method, path, &ada, body).await;
        assert_ne!(status, 429, "{index}");
    }
    let (status, _) = app.authorized_json("PUT", &path, &ada, edit(0)).await;
    assert_eq!(status, 429);
    // Deleting is never held back by what was created.
    app.clock.advance(Duration::from_secs(1));
    let (status, _) = app.authorized_json("DELETE", &path, &ada, None).await;
    assert_eq!(status, 204);
}

#[tokio::test]
async fn mentions_count_people_not_messages() {
    let app = TestApp::new();
    let ada = app.sign_up("ada@example.com").await;
    let hall = room(&app, &ada, "Hall").await;
    let crowd = |message: u32| -> String {
        (0..10)
            .map(|person| format!("@person_{message}_{person} "))
            .collect()
    };
    for message in 0..burst(Limit::Mention) / 10 {
        let (status, body) = say(&app, &ada, &hall, &crowd(message)).await;
        assert_eq!(status, 201, "{body}");
    }
    let (status, body) = say(&app, &ada, &hall, &crowd(9)).await;
    assert_eq!(status, 429);
    assert_eq!(body["error"]["message"], Limit::Mention.rule().message);
    // Talking without mentioning anyone goes on.
    assert_eq!(say(&app, &ada, &hall, "still here").await.0, 201);
    app.clock.advance(wait(&body));
    assert_eq!(say(&app, &ada, &hall, &crowd(9)).await.0, 201);
}

#[tokio::test]
async fn the_same_sentence_again_and_again_is_refused_short_ones_are_not() {
    let app = TestApp::new();
    let ada = app.sign_up("ada@example.com").await;
    let bob = app.sign_up("bob@example.com").await;
    let hall = room(&app, &ada, "Hall").await;
    let yard = room(&app, &ada, "Yard").await;
    let spam = "Join my group for free signals";
    let max = Limit::RepeatMessage.exact().max;
    for index in 0..max {
        // In any room.
        let place = if index % 2 == 0 { &hall } else { &yard };
        assert_eq!(say(&app, &ada, place, spam).await.0, 201);
        app.clock.advance(Duration::from_secs(5));
    }
    let (status, body) = say(&app, &ada, &hall, spam).await;
    assert_eq!(status, 429);
    assert_eq!(body["error"]["code"], "repeated_message");
    // The first one leaves the minute 45 seconds from now.
    assert_eq!(wait(&body), Duration::from_secs(45));
    // Something else goes through, as does the same from someone else, and a short line.
    assert_eq!(say(&app, &ada, &hall, "Something else to say").await.0, 201);
    assert_eq!(say(&app, &bob, &hall, spam).await.0, 201);
    for _ in 0..8 {
        assert_eq!(say(&app, &ada, &hall, "gm").await.0, 201);
    }
    assert!("gm".len() < MIN_REPEATED_CHARS);
    app.clock.advance(wait(&body) + Duration::from_millis(1));
    assert_eq!(say(&app, &ada, &hall, spam).await.0, 201);
}

#[tokio::test]
async fn a_full_minute_of_messages_names_when_the_next_fits() {
    let app = TestApp::new();
    let ada = app.sign_up("ada@example.com").await;
    let hall = room(&app, &ada, "Hall").await;
    for index in 0..Limit::PostMessage.exact().max {
        assert_eq!(say(&app, &ada, &hall, &format!("{index}")).await.0, 201);
        app.clock.advance(Duration::from_secs(1));
    }
    let (status, body) = say(&app, &ada, &hall, "more").await;
    assert_eq!(status, 429);
    assert_eq!(wait(&body), Duration::from_secs(30));
    app.clock.advance(Duration::from_millis(29_000));
    assert_eq!(say(&app, &ada, &hall, "more").await.0, 429);
    app.clock.advance(Duration::from_millis(1_001));
    assert_eq!(say(&app, &ada, &hall, "more").await.0, 201);
}

#[tokio::test]
async fn parallel_messages_cannot_pass_an_exact_limit_together() {
    let app = TestApp::new();
    let ada = app.sign_up("ada@example.com").await;
    let hall = room(&app, &ada, "Hall").await;
    let answers = join_all((0..80).map(|n| {
        let (app, ada, hall) = (&app, &ada, &hall);
        async move { say(app, ada, hall, &format!("{n}")).await.0 }
    }))
    .await;
    let stored = answers.iter().filter(|status| **status == 201).count();
    assert_eq!(stored, Limit::PostMessage.exact().max as usize);
}

#[tokio::test]
async fn doing_again_what_is_already_so_changes_nothing() {
    let app = TestApp::new();
    let ada = app.sign_up("ada@example.com").await;
    let hall = room(&app, &ada, "Hall").await;
    let (_, sent) = say(&app, &ada, &hall, "hello").await;
    let path = format!("{hall}/messages/{}", sent["id"]);
    let same = Some(json!({ "body": "hello" }));
    let (status, edited) = app.authorized_json("PATCH", &path, &ada, same).await;
    assert_eq!(status, 200);
    assert_eq!(edited["revision"], sent["revision"]);
    assert!(edited["edited_at_ms"].is_null());
    let reaction = format!("{path}/reactions/fire");
    let (_, off) = app.authorized_json("DELETE", &reaction, &ada, None).await;
    assert_eq!(off["revision"], sent["revision"]);
    let (_, first) = app.authorized_json("PUT", &reaction, &ada, None).await;
    let (status, again) = app.authorized_json("PUT", &reaction, &ada, None).await;
    assert_eq!(status, 200);
    assert_ne!(first["revision"], sent["revision"]);
    assert_eq!(again["revision"], first["revision"]);
}

async fn post(app: &TestApp, path: &str, client: &str, body: Value) -> (u16, Value) {
    let request = Request::post(path)
        .header("content-type", "application/json")
        .header("x-dexera-client", client)
        .body(Body::from(body.to_string()))
        .unwrap();
    app.request_json(request).await
}

/// Signs up from a network, with the code asked from it.
async fn sign_up(app: &TestApp, client: &str, name: &str) -> (u16, Value) {
    let email = format!("{name}@example.com");
    let (status, body) = post(
        app,
        "/v1/auth/email-codes",
        client,
        json!({ "email": email, "username": name }),
    )
    .await;
    assert_eq!(status, 202, "{body}");
    let code = app.mailer.last_code();
    post(
        app,
        "/v1/auth/accounts",
        client,
        json!({ "email": email, "code": code, "username": name, "password": PASSWORD }),
    )
    .await
}

#[tokio::test]
async fn a_network_creates_so_many_accounts_a_day() {
    let app = TestApp::new();
    const OFFICE: &str = "203.0.113.4";
    let limit = Limit::SignUp.exact();
    for index in 0..limit.max {
        let (status, body) = sign_up(&app, OFFICE, &format!("person_{index}")).await;
        assert_eq!(status, 201, "{body}");
        app.clock.advance(Duration::from_secs(600));
    }
    let (status, body) = sign_up(&app, OFFICE, "one_more").await;
    assert_eq!(status, 429, "{body}");
    assert_eq!(body["error"]["message"], Limit::SignUp.rule().message);
    let left = limit.per - Duration::from_secs(600 * u64::from(limit.max));
    assert_eq!(wait(&body), left);
    // Another network is free to, and the people already there sign in as ever.
    assert_eq!(sign_up(&app, "198.51.100.7", "elsewhere").await.0, 201);
    let login = json!({ "login": "person_0", "password": PASSWORD });
    let (status, _) = post(&app, "/v1/auth/password-session", OFFICE, login).await;
    assert_eq!(status, 201);
    app.clock.advance(left + Duration::from_secs(1));
    assert_eq!(sign_up(&app, OFFICE, "one_more").await.0, 201);
}

#[tokio::test]
async fn exact_waits_name_the_moment_an_attempt_is_admitted() {
    let app = TestApp::new();
    app.sign_up("ada@example.com").await;
    let login = json!({ "login": "ada", "password": "not the password" });
    for _ in 0..Limit::PasswordLogin.exact().max {
        let (status, _) = app
            .post_json("/v1/auth/password-session", login.clone())
            .await;
        assert_eq!(status, 401);
        app.clock.advance(Duration::from_secs(10));
    }
    let (status, body) = app
        .post_json("/v1/auth/password-session", login.clone())
        .await;
    assert_eq!(status, 429);
    assert_eq!(wait(&body), Duration::from_secs(800));
    app.clock.advance(Duration::from_millis(800_001));
    assert_eq!(
        app.post_json("/v1/auth/password-session", login).await.0,
        401
    );
}
