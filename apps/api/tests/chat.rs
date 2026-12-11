mod support;

use std::time::Duration;

use axum::{body::Body, http::Request};
use dexera_api::{
    AppState,
    auth::{SESSION_TTL, credentials::EmailAddress},
    chat::{MAX_OWNED_ROOMS, QUIET_POLL, SHORTEST_STREAM, TYPING_EVERY, TYPING_TTL},
    clock::Clock,
    limits::Exact,
    router,
    sse::{self, HEARTBEAT},
};
use serde_json::{Value, json};
use support::{LiveStream, START, TestApp, events};
use tower::ServiceExt;

const ROOMS: &str = "/v1/chat/rooms";

struct Person<'a> {
    app: &'a TestApp,
    token: String,
}

impl<'a> Person<'a> {
    async fn new(app: &'a TestApp, email: &str) -> Self {
        Self {
            app,
            token: app.sign_up(email).await,
        }
    }

    async fn get(&self, path: &str) -> (u16, Value) {
        self.app
            .authorized_json("GET", path, &self.token, None)
            .await
    }

    async fn post(&self, path: &str, body: Value) -> (u16, Value) {
        self.app
            .authorized_json("POST", path, &self.token, Some(body))
            .await
    }

    async fn send(&self, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
        self.app
            .authorized_json(method, path, &self.token, body)
            .await
    }

    async fn reply(&self, room: &str, body: &str, to: i64) -> (u16, Value) {
        self.post(&messages(room), json!({ "body": body, "reply_to": to }))
            .await
    }

    async fn edit(&self, room: &str, message: i64, body: &str) -> (u16, Value) {
        self.send(
            "PATCH",
            &format!("{}/{message}", messages(room)),
            Some(json!({ "body": body })),
        )
        .await
    }

    async fn unsay(&self, room: &str, message: i64) -> (u16, Value) {
        self.send("DELETE", &format!("{}/{message}", messages(room)), None)
            .await
    }

    async fn react(&self, room: &str, message: i64, reaction: &str, on: bool) -> (u16, Value) {
        let method = if on { "PUT" } else { "DELETE" };
        let path = format!("{}/{message}/reactions/{reaction}", messages(room));
        self.send(method, &path, None).await
    }

    async fn typing(&self, room: &str, on: bool) -> u16 {
        let method = if on { "PUT" } else { "DELETE" };
        self.send(method, &format!("{ROOMS}/{room}/typing"), None)
            .await
            .0
    }

    async fn page(&self, room: &str) -> Vec<Value> {
        let (status, page) = self.get(&messages(room)).await;
        assert_eq!(status, 200);
        page["messages"].as_array().unwrap().clone()
    }

    async fn delete(&self, room: &str) -> (u16, Value) {
        self.app
            .authorized_json("DELETE", &format!("{ROOMS}/{room}"), &self.token, None)
            .await
    }

    async fn create(&self, name: &str, password: Option<&str>) -> (u16, Value) {
        let body = match password {
            Some(password) => json!({ "name": name, "password": password }),
            None => json!({ "name": name }),
        };
        self.post(ROOMS, body).await
    }

    async fn join(&self, name: &str, password: &str) -> (u16, Value) {
        self.post(
            "/v1/chat/memberships",
            json!({ "name": name, "password": password }),
        )
        .await
    }

    async fn say(&self, room: &str, body: &str) -> (u16, Value) {
        self.post(&messages(room), json!({ "body": body })).await
    }

    async fn room_names(&self) -> Vec<String> {
        let (status, body) = self.get(ROOMS).await;
        assert_eq!(status, 200);
        body["rooms"]
            .as_array()
            .unwrap()
            .iter()
            .map(|room| room["name"].as_str().unwrap().to_owned())
            .collect()
    }

    /// The person's mention notifications, newest first.
    async fn mentions(&self) -> Vec<Value> {
        let (status, page) = self.get("/v1/notifications").await;
        assert_eq!(status, 200, "{page}");
        page["notifications"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|notification| notification["kind"] == "mention")
            .cloned()
            .collect()
    }

    async fn stream(&self, room: &str, after: i64) -> axum::http::Response<Body> {
        self.app
            .send(
                Request::get(format!("{ROOMS}/{room}/stream?after={after}"))
                    .header("authorization", format!("Bearer {}", self.token))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
    }
}

fn messages(room: &str) -> String {
    format!("{ROOMS}/{room}/messages")
}

fn id(room: &Value) -> String {
    room["id"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn public_rooms_are_listed_to_everyone_and_show_who_wrote_what() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;

    let (status, room) = ada.create("  Alpha   desk ", None).await;
    assert_eq!(status, 201);
    assert_eq!(room["name"], "Alpha desk");
    assert_eq!(room["visibility"], "public");
    assert_eq!(room["owned"], true);
    let room = id(&room);

    let (status, directory) = bob.get(ROOMS).await;
    assert_eq!(status, 200);
    assert_eq!(directory["rooms"][0]["owned"], false);
    assert_eq!(directory["rooms"][0]["visibility"], "public");
    // People appear under their username, never their email address.
    let bob_name = "bob";

    // Anyone signed in may post in a public room without joining it.
    assert_eq!(ada.say(&room, "  gm  ").await.0, 201);
    let (status, posted) = bob.say(&room, "gm, line one\nline two").await;
    assert_eq!(status, 201);
    assert_eq!(posted["author"]["mine"], true);
    assert_eq!(posted["author"]["name"], bob_name);

    let (status, page) = ada.get(&messages(&room)).await;
    assert_eq!(status, 200);
    assert_eq!(page["has_more"], false);
    let list = page["messages"].as_array().unwrap();
    assert_eq!(list.len(), 2);
    assert_eq!(list[0]["body"], "gm");
    assert_eq!(list[0]["author"]["mine"], true);
    assert_eq!(list[1]["author"]["mine"], false);
    assert_eq!(list[1]["author"]["name"], bob_name);
    assert_eq!(list[1]["body"], "gm, line one\nline two");
    assert_eq!(list[1]["sent_at_ms"], START.unix_ms());
    assert!(list[0]["id"].as_i64() < list[1]["id"].as_i64());

    assert!(!page.to_string().contains("@example.com"));

    // An account made before usernames existed gets a generated name, not its address.
    let email = "early@example.com";
    app.store
        .insert_account_without_username(&EmailAddress::parse(email).unwrap());
    let early = Person {
        app: &app,
        token: app.sign_in_with_code(email).await,
    };
    let (_, posted) = early.say(&room, "hello").await;
    let name = posted["author"]["name"].as_str().unwrap();
    assert!(
        name.starts_with("Trader ") && !name.contains("early"),
        "{name}"
    );
}

#[tokio::test]
async fn private_rooms_are_hidden_until_joined_with_their_name_and_password() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;

    let (status, room) = ada.create("Night desk", Some("correct horse")).await;
    assert_eq!(status, 201);
    assert_eq!(room["visibility"], "private");
    let room = id(&room);
    assert_eq!(ada.say(&room, "only us").await.0, 201);
    assert_eq!(ada.room_names().await, ["Night desk"]);

    // Outside the room, it is neither listed nor reachable by id.
    assert!(bob.room_names().await.is_empty());
    for (status, body) in [
        bob.get(&messages(&room)).await,
        bob.say(&room, "let me in").await,
    ] {
        assert_eq!(status, 404);
        assert_eq!(body["error"]["code"], "unknown_room");
    }
    assert_eq!(bob.stream(&room, 0).await.status(), 404);

    // A wrong password, an unknown name, a malformed value or no password all get the same
    // refusal. A malformed value could match no room, so it spends no attempt.
    for (name, password) in [
        ("Night desk", "wrong horse"),
        ("Day desk", "correct horse"),
        ("Night desk", "short"),
    ] {
        let (status, body) = bob.join(name, password).await;
        assert_eq!(status, 403, "{name} {password}");
        assert_eq!(body["error"]["code"], "room_join_refused");
    }
    let attempts = app.chat.join_attempt_count();
    assert_eq!(bob.join("Night desk", "short").await.0, 403);
    assert_eq!(app.chat.join_attempt_count(), attempts);
    let (status, _) = bob
        .post("/v1/chat/memberships", json!({ "name": "Night desk" }))
        .await;
    assert_eq!(status, 403);

    // The name matches regardless of case and spacing; the password must match exactly.
    assert_eq!(bob.join("night desk", " correct horse").await.0, 403);
    let (status, joined) = bob.join("  NIGHT   desk", "correct horse").await;
    assert_eq!(status, 200);
    assert_eq!(joined["id"], room);
    assert_eq!(joined["owned"], false);
    assert_eq!(bob.room_names().await, ["Night desk"]);
    let (status, page) = bob.get(&messages(&room)).await;
    assert_eq!(status, 200);
    assert_eq!(page["messages"][0]["body"], "only us");
    assert_eq!(bob.say(&room, "in").await.0, 201);
    // Joining again changes nothing.
    assert_eq!(bob.join("Night desk", "correct horse").await.0, 200);

    // Private rooms the person is in come before public rooms. A public room needs no password.
    let carol = Person::new(&app, "carol@example.com").await;
    assert_eq!(carol.create("A public room", None).await.0, 201);
    let (status, public) = bob
        .post("/v1/chat/memberships", json!({ "name": "a public room" }))
        .await;
    assert_eq!(status, 200);
    assert_eq!(public["visibility"], "public");
    assert_eq!(bob.room_names().await, ["Night desk", "A public room"]);
    assert_eq!(carol.room_names().await, ["A public room"]);
}

#[tokio::test]
async fn room_names_are_unique_and_validated() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    assert_eq!(ada.create("Secret base", Some("hunter22")).await.0, 201);

    // A private room's name is taken for everyone, whatever the case.
    let (status, body) = bob.create("SECRET  base", None).await;
    assert_eq!(status, 409);
    assert_eq!(body["error"]["code"], "room_name_taken");

    for (name, password, code) in [
        ("ab", None, "invalid_room_name"),
        ("bad/name", None, "invalid_room_name"),
        ("Fine name", Some("12345"), "invalid_room_password"),
        ("Fine name", Some(""), "invalid_room_password"),
    ] {
        let (status, body) = bob.create(name, password).await;
        assert_eq!(status, 400, "{name}");
        assert_eq!(body["error"]["code"], code, "{name}");
    }
    let (status, _) = bob
        .post(ROOMS, json!({ "name": "Fine name", "owner": "ada" }))
        .await;
    assert_eq!(status, 400);

    for index in 1..MAX_OWNED_ROOMS {
        assert_eq!(ada.create(&format!("Room {index}"), None).await.0, 201);
    }
    let (status, body) = ada.create("One too many", None).await;
    assert_eq!(status, 409);
    assert_eq!(body["error"]["code"], "room_limit_reached");
}

#[tokio::test]
async fn joining_by_name_is_rate_limited_per_account() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    assert_eq!(ada.create("Vault", Some("open sesame")).await.0, 201);
    for _ in 0..Exact::FindRoom.quota().max {
        assert_eq!(bob.join("Vault", "guess guess").await.0, 403);
    }
    // Even the right password is refused once the attempts are spent.
    let (status, body) = bob.join("Vault", "open sesame").await;
    assert_eq!(status, 429);
    assert_eq!(body["error"]["code"], "rate_limited");
    assert!(body["error"]["retry_after_seconds"].as_u64().unwrap() > 0);

    app.clock.advance(Exact::FindRoom.quota().per);
    assert_eq!(bob.join("Vault", "open sesame").await.0, 200);

    // Being told a name is taken says a room has it, so it spends a lookup too.
    let carol = Person::new(&app, "carol@example.com").await;
    for _ in 0..Exact::FindRoom.quota().max {
        assert_eq!(carol.create("VAULT", None).await.0, 409);
    }
    assert_eq!(carol.create("Vault", None).await.0, 429);
    assert_eq!(carol.join("Vault", "open sesame").await.0, 429);
    // Creating a room under a free name is not a lookup.
    assert_eq!(carol.create("Carol's den", None).await.0, 201);
}

#[tokio::test]
async fn password_guesses_are_limited_per_room_whoever_makes_them() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    assert_eq!(ada.create("Vault", Some("open sesame")).await.0, 201);
    // Guesses spread over many accounts share the room's limit.
    let mut guesses = 0;
    let mut account = 0;
    while guesses < Exact::GuessRoomPassword.quota().max {
        let guesser = Person::new(&app, &format!("guesser{account}@example.com")).await;
        account += 1;
        for _ in 0..Exact::FindRoom
            .quota()
            .max
            .min(Exact::GuessRoomPassword.quota().max - guesses)
        {
            assert_eq!(guesser.join("Vault", "guess guess").await.0, 403);
            guesses += 1;
        }
    }
    // Then even the right password, from someone who has not guessed, waits for the window.
    let bob = Person::new(&app, "bob@example.com").await;
    let (status, body) = bob.join("Vault", "open sesame").await;
    assert_eq!(status, 429);
    assert_eq!(body["error"]["code"], "rate_limited");
    // Other rooms are not affected.
    assert_eq!(ada.create("Other vault", Some("open sesame")).await.0, 201);
    assert_eq!(bob.join("Other vault", "open sesame").await.0, 200);

    app.clock.advance(Exact::FindRoom.quota().per);
    assert_eq!(bob.join("Vault", "open sesame").await.0, 200);
}

#[tokio::test]
async fn messages_are_bounded_rate_limited_and_paged() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let (_, room) = ada.create("Busy room", None).await;
    let room = id(&room);

    for body in [
        json!({ "body": "   " }),
        json!({ "body": "x".repeat(1_001) }),
    ] {
        assert_eq!(ada.post(&messages(&room), body).await.0, 400);
    }
    assert_eq!(ada.say(&room, &"é".repeat(1_000)).await.0, 201);
    assert_eq!(
        ada.get(&format!("{ROOMS}/not-a-room/messages")).await.0,
        404
    );
    assert_eq!(
        ada.get(&format!("{}?before=0", messages(&room))).await.0,
        400
    );

    for index in 1..Exact::PostMessage.quota().max {
        assert_eq!(ada.say(&room, &format!("message {index}")).await.0, 201);
    }
    let (status, body) = ada.say(&room, "one more").await;
    assert_eq!(status, 429);
    assert_eq!(body["error"]["code"], "rate_limited");

    app.clock.advance(Exact::PostMessage.quota().per);
    for index in 0..30 {
        assert_eq!(ada.say(&room, &format!("later {index}")).await.0, 201);
    }

    // 60 messages: the newest 50, then the 10 before them.
    let (_, page) = ada.get(&messages(&room)).await;
    let newest = page["messages"].as_array().unwrap();
    assert_eq!(newest.len(), 50);
    assert_eq!(page["has_more"], true);
    assert_eq!(newest.last().unwrap()["body"], "later 29");
    let first = newest[0]["id"].as_i64().unwrap();
    let (_, older) = ada
        .get(&format!("{}?before={first}", messages(&room)))
        .await;
    let older = older["messages"].as_array().unwrap();
    assert_eq!(older.len(), 10);
    assert_eq!(older[0]["body"].as_str().unwrap().chars().count(), 1_000);
    assert!(older.last().unwrap()["id"].as_i64().unwrap() < first);
}

#[tokio::test]
async fn streams_send_new_messages_in_order_then_heartbeats() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let (_, room) = ada.create("Live room", None).await;
    let room = id(&room);
    let (_, seen) = ada.say(&room, "already seen").await;
    ada.say(&room, "first new").await;
    bob.say(&room, "second new").await;

    let response = ada.stream(&room, seen["revision"].as_i64().unwrap()).await;
    assert_eq!(response.status(), 200);
    let (retry, live) = events(response, 4).await;
    assert_eq!(retry, Some(2_000));
    assert_eq!(live[0]["type"], "message");
    assert_eq!(live[0]["message"]["body"], "first new");
    assert_eq!(live[0]["message"]["author"]["mine"], true);
    assert_eq!(live[1]["message"]["body"], "second new");
    assert_eq!(live[1]["message"]["author"]["mine"], false);
    // A quiet room sends a heartbeat now and then.
    assert_eq!(live[2], json!({ "type": "heartbeat" }));
    assert_eq!(live[3], json!({ "type": "heartbeat" }));

    // A quiet stream opens with a heartbeat, sends one at least every fifteen seconds, and ends
    // by itself within its invocation's queries.
    let opened = app.clock.now();
    let (_, quiet) = events(bob.stream(&room, 3).await, usize::MAX).await;
    assert_eq!(quiet[0], json!({ "type": "heartbeat" }));
    let lasted = opened.until(app.clock.now());
    assert!(quiet.iter().all(|event| event["type"] == "heartbeat"));
    assert!(quiet.len() as u32 >= lasted.as_secs() as u32 / HEARTBEAT.as_secs() as u32);
    assert!(lasted >= SHORTEST_STREAM, "{lasted:?}");
    assert!(lasted < 2 * SHORTEST_STREAM, "{lasted:?}");
    assert_eq!(bob.stream(&room, -1).await.status(), 400);
}

#[tokio::test]
async fn only_a_rooms_creator_deletes_it_with_its_members_and_messages() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let carol = Person::new(&app, "carol@example.com").await;
    let (_, public) = ada.create("Open floor", None).await;
    let public = id(&public);
    let (_, private) = ada.create("Back office", Some("correct horse")).await;
    let private = id(&private);
    assert_eq!(bob.join("Back office", "correct horse").await.0, 200);
    assert_eq!(bob.say(&private, "see you inside").await.0, 201);

    // People who can open a room they did not create are told so; to anyone else a private
    // room stays unknown.
    for room in [&public, &private] {
        let (status, body) = bob.delete(room).await;
        assert_eq!(status, 403);
        assert_eq!(body["error"]["code"], "room_not_owned");
    }
    for room in [private.as_str(), "not-a-room"] {
        let (status, body) = carol.delete(room).await;
        assert_eq!(status, 404, "{room}");
        assert_eq!(body["error"]["code"], "unknown_room");
    }

    // A member's open stream ends at its next heartbeat once the room is gone.
    let stream = bob.stream(&private, 0).await;
    assert_eq!(stream.status(), 200);
    assert_eq!(ada.delete(&private).await, (204, Value::Null));
    let (_, after) = events(stream, usize::MAX).await;
    assert!(after.is_empty(), "{after:?}");

    assert_eq!(ada.delete(&private).await.0, 404);
    for (status, body) in [
        bob.get(&messages(&private)).await,
        bob.say(&private, "anyone?").await,
    ] {
        assert_eq!(status, 404);
        assert_eq!(body["error"]["code"], "unknown_room");
    }
    assert_eq!(bob.stream(&private, 0).await.status(), 404);
    assert_eq!(bob.room_names().await, ["Open floor"]);
    assert_eq!(ada.room_names().await, ["Open floor"]);

    // Its name is free again, and the room no longer counts toward its creator's limit.
    assert_eq!(carol.create("BACK office", None).await.0, 201);
    for index in 1..MAX_OWNED_ROOMS {
        assert_eq!(ada.create(&format!("Room {index}"), None).await.0, 201);
    }
}

#[tokio::test]
async fn streams_end_with_their_session() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let (_, room) = ada.create("Open floor", None).await;
    let room = id(&room);

    // Signing out ends an open stream before it sends anything more.
    let stream = bob.stream(&room, 0).await;
    assert_eq!(stream.status(), 200);
    let (status, _) = app
        .authorized_json("DELETE", "/v1/auth/session", &bob.token, None)
        .await;
    assert_eq!(status, 204);
    assert_eq!(ada.say(&room, "after you left").await.0, 201);
    let (_, after) = events(stream, usize::MAX).await;
    assert!(after.is_empty(), "{after:?}");
    assert_eq!(bob.stream(&room, 0).await.status(), 401);

    // So does reaching the session's expiry.
    let stream = ada.stream(&room, 0).await;
    app.clock.advance(SESSION_TTL);
    let (_, after) = events(stream, usize::MAX).await;
    assert!(after.is_empty(), "{after:?}");
}

#[tokio::test]
async fn a_quiet_room_is_read_every_two_seconds_until_something_happens() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let (_, room) = ada.create("Quiet room", None).await;
    let room = id(&room);
    let mut live = LiveStream::new(ada.stream(&room, 0).await);
    assert_eq!(live.next().await.unwrap()["type"], "heartbeat");
    // After a silence a message shows within two seconds, and typing within four.
    for _ in 0..2 {
        assert_eq!(live.next().await.unwrap()["type"], "heartbeat");
    }
    let said = app.clock.now();
    bob.say(&room, "hello").await;
    assert_eq!(live.next().await.unwrap()["type"], "message");
    assert!(said.until(app.clock.now()) <= QUIET_POLL);
    // What follows shows within a second.
    let said = app.clock.now();
    bob.say(&room, "anyone?").await;
    assert_eq!(live.next().await.unwrap()["type"], "message");
    assert!(said.until(app.clock.now()) <= sse::POLL);
    let (_, quiet) = ada.create("Other room", None).await;
    let quiet = id(&quiet);
    let mut live = LiveStream::new(ada.stream(&quiet, 0).await);
    assert_eq!(live.next().await.unwrap()["type"], "heartbeat");
    bob.typing(&quiet, true).await;
    let typed = app.clock.now();
    assert_eq!(live.next().await.unwrap()["people"], json!(["bob"]));
    assert!(typed.until(app.clock.now()) <= 2 * QUIET_POLL);
}

#[tokio::test]
async fn a_quiet_stream_reads_the_room_within_its_budget() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let (_, room) = ada.create("Quiet room", None).await;
    let before = app.chat.reads();
    let opened = app.clock.now();
    events(ada.stream(&id(&room), 0).await, usize::MAX).await;
    let seconds = opened.until(app.clock.now()).as_secs() as usize;
    let after = app.chat.reads();
    let reads = after.activity - before.activity;
    let typing = after.typing - before.typing;
    let poll = QUIET_POLL.as_secs() as usize;
    // One row each (tests/harness/stream-reads.test.mjs): the revision every two seconds, and
    // who is typing every four.
    assert!(reads <= seconds / poll + 1, "{reads} in {seconds}s");
    assert!(
        typing <= seconds / (poll * TYPING_EVERY as usize) + 1,
        "{typing} in {seconds}s"
    );
}

#[tokio::test]
async fn storage_outages_and_missing_sessions_are_reported() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let (_, room) = ada.create("Fragile room", None).await;
    let room = id(&room);

    let response = ada.stream(&room, 0).await;
    app.chat.set_unavailable(true);
    let (_, failed) = events(response, usize::MAX).await;
    assert_eq!(failed.len(), 1);
    assert_eq!(failed[0]["type"], "error");
    assert_eq!(failed[0]["error"]["code"], "unavailable");

    let (status, body) = ada.get(ROOMS).await;
    assert_eq!(status, 503);
    assert_eq!(
        body["error"]["message"],
        "Chat is unavailable right now. Try again later."
    );
    app.chat.set_unavailable(false);

    let (status, body) = app
        .request_json(Request::get(ROOMS).body(Body::empty()).unwrap())
        .await;
    assert_eq!(status, 401);
    assert_eq!(body["error"]["code"], "unauthenticated");

    // An unconfigured API answers 503 rather than treating the request as signed out.
    let response = router(AppState::unconfigured())
        .oneshot(
            Request::get(ROOMS)
                .header("authorization", format!("Bearer {}", ada.token))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), 503);
}

#[tokio::test]
async fn authors_edit_and_delete_their_messages_and_others_reply_to_them() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let (_, room) = ada.create("Edit room", None).await;
    let room = id(&room);
    let (_, first) = ada.say(&room, "BTC looks heavy").await;
    let first = first["id"].as_i64().unwrap();
    assert_eq!(first, 1);

    // A reply carries who and what it answers.
    let (status, reply) = bob.reply(&room, "agreed", first).await;
    assert_eq!(status, 201);
    assert_eq!(reply["reply"]["id"], first);
    assert_eq!(reply["reply"]["author"]["name"], "ada");
    assert_eq!(reply["reply"]["author"]["mine"], false);
    assert_eq!(reply["reply"]["excerpt"], "BTC looks heavy");
    let reply_id = reply["id"].as_i64().unwrap();
    for to in [999, 0] {
        let (status, _) = bob.reply(&room, "lost", to).await;
        assert_eq!(status, if to == 0 { 400 } else { 404 }, "{to}");
    }
    // Replies stay in their room.
    let (_, elsewhere) = bob.create("Other room", None).await;
    let (status, body) = bob.reply(&id(&elsewhere), "wrong room", first).await;
    assert_eq!(status, 404);
    assert_eq!(body["error"]["code"], "unknown_message");

    // Only the author edits, with the same text rules as posting.
    let (status, body) = bob.edit(&room, first, "BTC looks great").await;
    assert_eq!(status, 403);
    assert_eq!(body["error"]["code"], "message_not_owned");
    assert_eq!(ada.edit(&room, first, "   ").await.0, 400);
    assert_eq!(ada.edit(&room, first, &"x".repeat(1_001)).await.0, 400);
    assert_eq!(ada.edit(&room, 999, "nope").await.0, 404);
    assert_eq!(ada.edit(&room, -1, "nope").await.0, 404);
    let (status, edited) = ada.edit(&room, first, "  BTC looks heavier  ").await;
    assert_eq!(status, 200);
    assert_eq!(edited["body"], "BTC looks heavier");
    assert_eq!(edited["edited_at_ms"], START.unix_ms());
    assert!(edited["revision"].as_i64().unwrap() > reply["revision"].as_i64().unwrap());
    let page = bob.page(&room).await;
    assert_eq!(page[1]["reply"]["excerpt"], "BTC looks heavier");

    // Only the author deletes; a deleted message is gone from history and can't be changed,
    // answered or reacted to, and replies to it say so by leaving out its text.
    let (status, body) = ada.unsay(&room, reply_id).await;
    assert_eq!(status, 403);
    assert_eq!(body["error"]["code"], "message_not_owned");
    let before = bob.page(&room).await[1]["revision"].as_i64().unwrap();
    assert_eq!(ada.unsay(&room, first).await, (204, Value::Null));
    // The reply is sent again, now answering a deleted message, after the deletion.
    let (_, live) = events(bob.stream(&room, before).await, 2).await;
    assert_eq!(live[0]["type"], "deleted");
    assert_eq!(live[1]["message"]["id"], reply_id);
    assert!(live[1]["message"]["reply"].get("excerpt").is_none());
    let page = bob.page(&room).await;
    assert_eq!(page.len(), 1);
    assert_eq!(page[0]["id"], reply_id);
    assert_eq!(page[0]["reply"]["id"], first);
    assert!(page[0]["reply"].get("excerpt").is_none());
    for (status, body) in [
        ada.unsay(&room, first).await,
        ada.edit(&room, first, "back").await,
        bob.react(&room, first, "like", true).await,
        bob.reply(&room, "to nothing", first).await,
    ] {
        assert_eq!(status, 404);
        assert_eq!(body["error"]["code"], "unknown_message");
    }
}

#[tokio::test]
async fn people_add_each_reaction_once_and_see_their_own() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let (_, room) = ada.create("React room", None).await;
    let room = id(&room);
    let (_, message) = ada.say(&room, "shipped it").await;
    let message = message["id"].as_i64().unwrap();
    assert_eq!(message, 1);

    let (status, reacted) = bob.react(&room, message, "fire", true).await;
    assert_eq!(status, 200);
    assert_eq!(
        reacted["reactions"],
        json!([{ "reaction": "fire", "count": 1, "mine": true }])
    );
    // Adding it again changes nothing; kinds stay in the order first added.
    bob.react(&room, message, "fire", true).await;
    ada.react(&room, message, "like", true).await;
    let (_, both) = ada.react(&room, message, "fire", true).await;
    assert_eq!(
        both["reactions"],
        json!([
            { "reaction": "fire", "count": 2, "mine": true },
            { "reaction": "like", "count": 1, "mine": true },
        ])
    );
    let page = bob.page(&room).await;
    assert_eq!(page[0]["reactions"][0]["mine"], true);
    assert_eq!(page[0]["reactions"][1]["mine"], false);

    // Removing one the person never added changes nothing.
    let (status, removed) = bob.react(&room, message, "like", false).await;
    assert_eq!(status, 200);
    assert_eq!(removed["reactions"][1]["count"], 1);
    let (_, removed) = ada.react(&room, message, "like", false).await;
    assert_eq!(
        removed["reactions"],
        json!([{ "reaction": "fire", "count": 2, "mine": true }])
    );
    let (status, body) = bob.react(&room, message, "smile", true).await;
    assert_eq!(status, 400);
    assert_eq!(body["error"]["code"], "invalid_request");
    assert_eq!(bob.react(&room, 999, "fire", true).await.0, 404);

    // A message is changed only through its own room: naming it under another room the person
    // can open changes nothing.
    let (_, other) = ada.create("Other room", None).await;
    let other = id(&other);
    assert_eq!(bob.react(&other, message, "fire", false).await.0, 404);
    let page = bob.page(&room).await;
    let still = page.iter().find(|item| item["id"] == message).unwrap();
    assert_eq!(still["reactions"][0]["count"], 2);

    // A private room's messages can't be reacted to from outside.
    let (_, private) = ada.create("Quiet room", Some("correct horse")).await;
    let private = id(&private);
    let (_, secret) = ada.say(&private, "inside").await;
    let (status, body) = bob
        .react(&private, secret["id"].as_i64().unwrap(), "eyes", true)
        .await;
    assert_eq!(status, 404);
    assert_eq!(body["error"]["code"], "unknown_room");
}

#[tokio::test]
async fn streams_send_edits_reactions_and_deletions_by_revision() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let (_, room) = ada.create("Change room", None).await;
    let room = id(&room);
    let (_, first) = ada.say(&room, "first").await;
    let (_, second) = bob.say(&room, "second").await;
    let seen = second["revision"].as_i64().unwrap();
    let first = first["id"].as_i64().unwrap();
    let second = second["id"].as_i64().unwrap();

    ada.edit(&room, first, "first, edited").await;
    bob.react(&room, first, "rocket", true).await;
    assert_eq!(bob.unsay(&room, second).await.0, 204);

    // Each changed message is sent once, as it now is, in revision order.
    let (_, live) = events(ada.stream(&room, seen).await, 3).await;
    assert_eq!(live[0]["type"], "message");
    assert_eq!(live[0]["message"]["id"], first);
    assert_eq!(live[0]["message"]["body"], "first, edited");
    assert_eq!(live[0]["message"]["reactions"][0]["reaction"], "rocket");
    assert_eq!(live[0]["message"]["reactions"][0]["mine"], false);
    assert_eq!(
        live[1],
        json!({ "type": "deleted", "id": second, "revision": seen + 3 })
    );
    assert_eq!(live[2], json!({ "type": "heartbeat" }));
    // Nothing is sent again from the last revision.
    let (_, after) = events(ada.stream(&room, seen + 3).await, 1).await;
    assert_eq!(after, [json!({ "type": "heartbeat" })]);
}

#[tokio::test]
async fn others_see_who_is_typing_until_it_lapses_or_they_post() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let carol = Person::new(&app, "carol@example.com").await;
    let (_, room) = ada.create("Typing room", None).await;
    let room = id(&room);

    // Typing lasts six seconds unless renewed; each stream read here is one second.
    assert_eq!(bob.typing(&room, true).await, 204);
    assert_eq!(ada.typing(&room, true).await, 204);
    let (_, live) = events(ada.stream(&room, 0).await, 2).await;
    assert_eq!(live[0], json!({ "type": "typing", "people": ["bob"] }));
    assert_eq!(live[1], json!({ "type": "typing", "people": [] }));
    assert_eq!(TYPING_TTL, Duration::from_secs(6));

    // Posting or stopping ends it at once.
    bob.typing(&room, true).await;
    carol.typing(&room, true).await;
    bob.say(&room, "done typing").await;
    assert_eq!(carol.typing(&room, false).await, 204);
    let (_, live) = events(ada.stream(&room, 0).await, 2).await;
    assert_eq!(live[0]["type"], "message");
    assert_eq!(live[1], json!({ "type": "heartbeat" }));

    // People keep their place while they renew, in the order they started; a lapse sends them
    // to the end.
    let (_, room) = ada.create("Order room", None).await;
    let room = id(&room);
    bob.typing(&room, true).await;
    app.clock.advance(Duration::from_secs(1));
    carol.typing(&room, true).await;
    let (_, live) = events(ada.stream(&room, 0).await, 1).await;
    assert_eq!(live[0]["people"], json!(["bob", "carol"]));
    carol.typing(&room, true).await;
    bob.typing(&room, true).await;
    let (_, live) = events(ada.stream(&room, 0).await, 1).await;
    assert_eq!(live[0]["people"], json!(["bob", "carol"]));
    app.clock.advance(TYPING_TTL);
    carol.typing(&room, true).await;
    app.clock.advance(Duration::from_secs(1));
    bob.typing(&room, true).await;
    let (_, live) = events(ada.stream(&room, 0).await, 1).await;
    assert_eq!(live[0]["people"], json!(["carol", "bob"]));

    // Typing in a private room needs to be in it.
    let (_, private) = ada.create("Hidden room", Some("correct horse")).await;
    assert_eq!(bob.typing(&id(&private), true).await, 404);
}

#[tokio::test]
async fn mentions_notify_the_people_who_can_read_the_room() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let carol = Person::new(&app, "carol@example.com").await;
    let (_, room) = ada.create("Night desk", Some("correct horse")).await;
    let room = id(&room);
    assert_eq!(bob.join("Night desk", "correct horse").await.0, 200);

    // A member is told, someone outside the private room is not, and the author never is.
    let (status, posted) = ada
        .say(&room, "@BOB and @carol, @ada here: @bob again")
        .await;
    assert_eq!(status, 201);
    let mentions = bob.mentions().await;
    assert_eq!(mentions.len(), 1, "named twice, told once");
    let mention = &mentions[0];
    assert_eq!(mention["room"], room.as_str());
    assert_eq!(mention["room_name"], "Night desk");
    assert_eq!(mention["message"], posted["id"]);
    assert_eq!(mention["author"]["name"], "ada");
    assert_eq!(mention["excerpt"], "@BOB and @carol, @ada here: @bob again");
    assert!(carol.mentions().await.is_empty());
    assert!(ada.mentions().await.is_empty());

    // In a public room everyone signed in can read, so everyone named is told.
    let (_, public) = carol.create("Lobby", None).await;
    let public = id(&public);
    let (_, hello) = bob.say(&public, "gm @carol").await;
    assert_eq!(carol.mentions().await.len(), 1);
    // Edits notify nobody, however many names they add.
    assert_eq!(
        bob.edit(&public, hello["id"].as_i64().unwrap(), "gm @carol @ada")
            .await
            .0,
        200
    );
    assert!(ada.mentions().await.is_empty());

    // Ten distinct names at most notify; the rest are ignored, real or not.
    let crowd: Vec<String> = (0..10).map(|n| format!("@nobody_{n}")).collect();
    bob.say(&public, &format!("{} @ada", crowd.join(" "))).await;
    assert!(ada.mentions().await.is_empty());

    // Deleting the message takes its notifications with it.
    let (_, ping) = ada.say(&public, "@carol ping").await;
    assert_eq!(carol.mentions().await.len(), 2);
    assert_eq!(
        carol.unsay(&public, ping["id"].as_i64().unwrap()).await.0,
        403
    );
    assert_eq!(
        ada.unsay(&public, ping["id"].as_i64().unwrap()).await.0,
        204
    );
    let left = carol.mentions().await;
    assert_eq!(left.len(), 1);
    assert_eq!(left[0]["message"], hello["id"]);

    // So does deleting the room.
    assert_eq!(ada.delete(&room).await.0, 204);
    assert!(bob.mentions().await.is_empty());
    assert_eq!(carol.mentions().await.len(), 1);
}

#[tokio::test]
async fn mentions_copy_who_wrote_them_as_they_were() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let (_, room) = ada.create("Lobby", None).await;
    let room = id(&room);
    // An account made before usernames existed is named as everywhere else in chat.
    let email = "early@example.com";
    app.store
        .insert_account_without_username(&EmailAddress::parse(email).unwrap());
    let early = Person {
        app: &app,
        token: app.sign_in_with_code(email).await,
    };
    let long = format!("@ada {}", "lorem ipsum ".repeat(20));
    let (status, posted) = early.say(&room, &long).await;
    assert_eq!(status, 201);
    let mentions = ada.mentions().await;
    assert_eq!(mentions.len(), 1);
    let name = mentions[0]["author"]["name"].as_str().unwrap();
    assert_eq!(name, posted["author"]["name"].as_str().unwrap());
    assert!(name.starts_with("Trader "), "{name}");
    let excerpt = mentions[0]["excerpt"].as_str().unwrap();
    assert_eq!(excerpt.chars().count(), 140);
    assert!(excerpt.ends_with('…'), "{excerpt}");
    // Nobody can mention someone who has no username.
    assert!(early.mentions().await.is_empty());
}

#[tokio::test]
async fn simulated_people_chat_around_the_clock_and_answer_real_people() {
    let app = TestApp::simulated();
    let ada = Person::new(&app, "ada@example.com").await;
    // Someone already has one of the simulated rooms' names: the simulation leaves it alone.
    let (_, taken) = ada.create("Bitcoin", None).await;
    let taken = id(&taken);

    let (_, directory) = ada.get(ROOMS).await;
    let rooms = directory["rooms"].as_array().unwrap().clone();
    let names: Vec<&str> = rooms
        .iter()
        .map(|room| room["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "Bitcoin",
            "Ethereum",
            "Lobby",
            "Memecoins",
            "Off topic",
            "Perps",
            "Solana"
        ]
    );
    assert!(rooms.iter().all(|room| room["visibility"] == "public"));
    assert_eq!(
        rooms.iter().filter(|room| room["owned"] == true).count(),
        1,
        "only ada's Bitcoin"
    );
    let lobby = id(rooms.iter().find(|room| room["name"] == "Lobby").unwrap());
    // Pictures are fetched a few at a time while a room's stream is open.
    let (_, opened) = events(ada.stream(&taken, 0).await, 1).await;
    assert_eq!(opened, [json!({ "type": "heartbeat" })]);

    // Opening a room plays its last hour: several people talk, with pictures, and the same
    // history comes back however often it is read.
    let history = ada.page(&lobby).await;
    assert_eq!(history.len(), 50);
    let authors: std::collections::HashSet<&str> = history
        .iter()
        .map(|message| message["author"]["name"].as_str().unwrap())
        .collect();
    assert!(authors.len() >= 5, "{authors:?}");
    assert!(
        history
            .iter()
            .any(|message| message["author"]["avatar"].is_string())
    );
    assert!(
        history
            .iter()
            .all(|message| message["author"]["mine"] == false)
    );
    assert!(
        history
            .iter()
            .all(|message| message["sent_at_ms"].as_i64().unwrap() <= START.unix_ms())
    );
    assert_eq!(ada.page(&lobby).await, history);
    assert!(ada.page(&taken).await.is_empty());

    // Time passes: more is said, nothing twice.
    app.clock.advance(Duration::from_secs(15 * 60));
    let later = ada.page(&lobby).await;
    let newest = |page: &[Value]| page.last().unwrap()["id"].as_i64().unwrap();
    assert!(newest(&later) > newest(&history));
    let said: Vec<(i64, &str)> = later
        .iter()
        .map(|message| {
            (
                message["sent_at_ms"].as_i64().unwrap(),
                message["author"]["name"].as_str().unwrap(),
            )
        })
        .collect();
    let unique: std::collections::HashSet<&(i64, &str)> = said.iter().collect();
    assert_eq!(unique.len(), said.len());
    // Simulated people mention each other, and are told like anyone.
    assert!(
        later
            .iter()
            .any(|message| message["body"].as_str().unwrap().contains('@'))
    );
    assert!(app.notifications.count() > 0);

    // Mentioning someone gets an answer to that message.
    let (_, asked) = ada.say(&lobby, "@mira_k you around?").await;
    let asked = asked["id"].as_i64().unwrap();
    app.clock.advance(Duration::from_secs(45));
    let answered = ada.page(&lobby).await;
    let answer = answered
        .iter()
        .find(|message| message["reply"]["id"] == asked)
        .expect("an answer");
    assert_eq!(answer["author"]["name"], "mira_k");
    assert_eq!(answer["reply"]["author"]["mine"], true);

    // The live room shows people typing before their lines arrive.
    let seen = answered
        .iter()
        .map(|message| message["revision"].as_i64().unwrap())
        .max()
        .unwrap();
    let (_, live) = events(ada.stream(&lobby, seen).await, 60).await;
    let typing = live
        .iter()
        .position(|event| {
            event["type"] == "typing" && !event["people"].as_array().unwrap().is_empty()
        })
        .expect("someone typing");
    let typist = &live[typing]["people"][0];
    assert!(live[typing..].iter().any(|event| {
        event["type"] == "message" && event["message"]["author"]["name"] == *typist
    }));
}

#[tokio::test]
async fn market_pings_snapshot_prices_on_post_and_preserve_them_on_edit() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let (_, room) = ada.create("Markets", None).await;
    let room = id(&room);

    // Posting with a listed perpetual snapshots its current price and 24h change.
    let (status, posted) = ada
        .say(&room, "$BTC-PERP will improve right? Not $FAKE-PERP.")
        .await;
    assert_eq!(status, 201, "{posted}");
    let message_id = posted["id"].as_i64().unwrap();
    let pings = posted["pings"].as_array().unwrap();
    assert_eq!(pings.len(), 1, "{pings:?}");
    assert_eq!(pings[0]["instrument"], "BTC-PERP");
    let initial_btc_price = pings[0]["price"].as_f64().expect("snapshot price");
    assert!(initial_btc_price > 0.0);
    assert!(pings[0]["change_24h"].as_f64().is_some());

    // Another participant reading the room or its stream receives the same snapshot.
    let (_, streamed) = events(bob.stream(&room, 0).await, 5).await;
    let delivered = streamed
        .iter()
        .find(|event| event["type"] == "message" && event["message"]["id"] == message_id)
        .expect("streamed ping message");
    assert_eq!(delivered["message"]["pings"], posted["pings"]);

    // Advance time so prices move, then edit the message to keep BTC-PERP and add ETH-USDC.
    app.clock.advance(Duration::from_secs(30 * 60));
    let (status, edited) = ada
        .edit(&room, message_id, "$BTC-PERP and $ETH-USDC look strong.")
        .await;
    assert_eq!(status, 200, "{edited}");
    let edited_pings = edited["pings"].as_array().unwrap();
    assert_eq!(edited_pings.len(), 2, "{edited_pings:?}");
    assert_eq!(edited_pings[0]["instrument"], "BTC-PERP");
    assert_eq!(
        edited_pings[0]["price"].as_f64(),
        Some(initial_btc_price),
        "original snapshot price is preserved on edit"
    );
    assert_eq!(edited_pings[1]["instrument"], "ETH-USDC");
    assert!(edited_pings[1]["price"].as_f64().is_some_and(|p| p > 0.0));

    // Removing pings from an edit clears them.
    let (status, plain) = ada.edit(&room, message_id, "Never mind.").await;
    assert_eq!(status, 200, "{plain}");
    assert_eq!(plain["pings"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn market_pings_do_not_block_chat_when_market_data_is_absent() {
    let app = TestApp::without_providers();
    let ada = Person::new(&app, "ada@example.com").await;
    let (_, room) = ada.create("Offline", None).await;
    let room = id(&room);

    let (status, posted) = ada.say(&room, "$BTC-PERP still sends cleanly").await;
    assert_eq!(status, 201, "{posted}");
    assert_eq!(posted["pings"].as_array().unwrap().len(), 0);
}
