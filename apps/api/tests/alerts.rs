mod support;

use std::time::Duration;

use axum::{body::Body, http::Request};
use dexera_api::{
    alerts::{
        AlertSide, CHECK_BATCH, MAX_ALERTS, MAX_MESSAGE_CHARS, REFIRE_INTERVAL,
        job::{self, MAX_WRITES},
        notify_delisted,
        store::{AlertReads, AlertRecord, AlertStore, Restart},
    },
    auth::credentials::EmailAddress,
    clock::Clock,
    limits::Exact,
    market::{InstrumentId, history::Delisting},
    store::{AccountId, AuthStore, Revision},
};
use serde_json::{Value, json};
use support::{START, ScriptedMarket, TestApp};

const ALERTS: &str = "/v1/alerts";
const CHANGES: &str = "/v1/alerts/changes";
const RESTART: &str = "/v1/alerts/restart";
const DELETE: &str = "/v1/alerts/delete";
const NOTIFICATIONS: &str = "/v1/notifications";
const CLEAR: &str = "/v1/notifications/clear";

/// Every notification of `kinds` marked read.
fn all_read(kinds: &[&str]) -> Option<Value> {
    Some(json!({ "read": true, "kinds": kinds }))
}

fn of_kinds(kinds: &[&str]) -> Option<Value> {
    Some(json!({ "kinds": kinds }))
}

fn at(seconds: u64) -> Duration {
    Duration::from_secs(seconds)
}

fn crossing_up(level: f64) -> Value {
    json!({
        "instrument": ScriptedMarket::INSTRUMENT,
        "metric": "price",
        "condition": "crossing_up",
        "level": level,
        "frequency": "once",
    })
}

fn with(mut request: Value, field: &str, value: Value) -> Value {
    request[field] = value;
    request
}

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

    async fn send(&self, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
        self.app
            .authorized_json(method, path, &self.token, body)
            .await
    }

    async fn create(&self, request: Value) -> (u16, Value) {
        self.send("POST", ALERTS, Some(request)).await
    }

    async fn created(&self, request: Value) -> String {
        let (status, alert) = self.create(request).await;
        assert_eq!(status, 201, "{alert}");
        alert["id"].as_str().unwrap().to_owned()
    }

    async fn alerts(&self) -> Vec<Value> {
        let (status, body) = self.send("GET", ALERTS, None).await;
        assert_eq!(status, 200, "{body}");
        body["alerts"].as_array().unwrap().clone()
    }

    async fn notifications(&self) -> Value {
        let (status, body) = self.send("GET", NOTIFICATIONS, None).await;
        assert_eq!(status, 200, "{body}");
        body
    }

    /// What a tab's check returns after notification `after` (from the start for 0), since
    /// `version` when given.
    async fn changes(&self, after: i64, version: Option<i64>) -> Value {
        let mut query = Vec::new();
        if after != 0 {
            query.push(format!("after={after}"));
        }
        if let Some(version) = version {
            query.push(format!("version={version}"));
        }
        let (status, body) = self
            .send("GET", &format!("{CHANGES}?{}", query.join("&")), None)
            .await;
        assert_eq!(status, 200, "{body}");
        body
    }

    /// What a tab learns from one check after `after`, as events: the alerts, then each new
    /// notification, oldest first.
    async fn check(&self, after: i64) -> Vec<Value> {
        let changes = self.changes(after, None).await;
        let mut events = vec![json!({ "type": "alerts", "alerts": changes["alerts"] })];
        events.extend(
            changes["notifications"].as_array().unwrap().iter().map(
                |notification| json!({ "type": "notification", "notification": notification }),
            ),
        );
        events
    }

    /// A minute passes, the alert job runs, and a tab checks after `after`.
    async fn minute(&self, after: i64) -> Vec<Value> {
        self.app.minute().await;
        self.check(after).await
    }
}

fn of_type<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events
        .iter()
        .filter(|event| event["type"] == kind)
        .collect()
}

#[tokio::test]
async fn a_check_takes_only_a_notification_id_and_a_version() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    for query in [
        "?after=0",
        "?after=-1",
        "?after=x",
        "?before=1",
        "?version=-1",
        "?version=x",
    ] {
        let response = app
            .send(
                Request::get(format!("{CHANGES}{query}"))
                    .header("authorization", format!("Bearer {}", person.token))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await;
        assert_eq!(response.status(), 400, "{query}");
    }
}

#[tokio::test]
async fn every_route_needs_a_session() {
    let (app, _) = TestApp::scripted(100.0);
    for (method, path) in [
        ("GET", ALERTS.to_owned()),
        ("GET", CHANGES.to_owned()),
        ("GET", NOTIFICATIONS.to_owned()),
        ("PATCH", NOTIFICATIONS.to_owned()),
        ("POST", CLEAR.to_owned()),
        ("POST", RESTART.to_owned()),
        ("POST", DELETE.to_owned()),
    ] {
        let (status, body) = app
            .request_json(
                Request::builder()
                    .method(method)
                    .uri(&path)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await;
        assert_eq!(status, 401, "{method} {path}");
        assert_eq!(body["error"]["code"], "unauthenticated");
    }
}

#[tokio::test]
async fn an_alert_is_armed_from_the_side_the_price_is_on() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let (status, alert) = person
        .create(with(
            crossing_up(105.0),
            "message",
            json!("  Breakout above 105  "),
        ))
        .await;
    assert_eq!(status, 201, "{alert}");
    assert_eq!(alert["status"], "active");
    assert_eq!(alert["side"], "below");
    assert_eq!(alert["message"], "Breakout above 105");
    assert_eq!(alert["trigger_count"], 0);
    assert_eq!(alert["created_at"], START.unix_ms());
    assert!(alert.get("expires_at").is_none());
    // Greater than starts from no side, so it can fire as soon as it is evaluated.
    let (_, above) = person
        .create(with(crossing_up(90.0), "condition", json!("above")))
        .await;
    assert!(above.get("side").is_none());
    let listed = person.alerts().await;
    assert_eq!(listed.len(), 2);
    assert_eq!(listed[0]["id"], above["id"], "newest first");
}

#[tokio::test]
async fn an_alert_on_a_one_letter_market_fires_and_reads_back() {
    let (app, market) = TestApp::scripted(100.0);
    let ada = Person::new(&app, "ada@example.com").await;
    let request = |instrument: &str| with(crossing_up(110.0), "instrument", json!(instrument));
    ada.created(request(ScriptedMarket::ONE_LETTER)).await;
    market.set(at(1), 111.0);
    ada.minute(0).await;
    let alerts = ada.alerts().await;
    assert_eq!(alerts[0]["instrument"], ScriptedMarket::ONE_LETTER);
    assert_eq!(alerts[0]["trigger_count"], 1);
    let notifications = ada.notifications().await;
    assert!(
        notifications
            .to_string()
            .contains(r#""instrument":"S-PERP""#),
        "{notifications}"
    );
    for malformed in ["-PERP", "s-PERP", "S-P", "S"] {
        assert_eq!(ada.create(request(malformed)).await.0, 400, "{malformed}");
    }
}

#[tokio::test]
async fn invalid_alerts_are_refused_with_their_own_codes() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let year = 365 * 24 * 60 * 60 * 1000;
    let cases = [
        (
            with(crossing_up(0.0), "level", json!(0)),
            400,
            "invalid_alert_level",
        ),
        (
            with(crossing_up(1.0), "level", json!(-3)),
            400,
            "invalid_alert_level",
        ),
        (
            with(
                with(crossing_up(1.0), "metric", json!("change_24h")),
                "level",
                json!(-150),
            ),
            400,
            "invalid_alert_level",
        ),
        (
            with(crossing_up(105.0), "expires_at", json!(START.unix_ms())),
            400,
            "invalid_alert_expiry",
        ),
        (
            with(
                crossing_up(105.0),
                "expires_at",
                json!(START.unix_ms() + year + 1),
            ),
            400,
            "invalid_alert_expiry",
        ),
        (
            with(
                crossing_up(105.0),
                "message",
                json!("a".repeat(MAX_MESSAGE_CHARS + 1)),
            ),
            400,
            "invalid_alert_message",
        ),
        (
            with(crossing_up(105.0), "message", json!("two\nlines")),
            400,
            "invalid_alert_message",
        ),
        (
            with(crossing_up(105.0), "instrument", json!("ETH-PERP")),
            404,
            "unknown_instrument",
        ),
        (
            with(crossing_up(105.0), "condition", json!("touching")),
            400,
            "invalid_request",
        ),
        (
            with(crossing_up(105.0), "owner", json!("someone")),
            400,
            "invalid_request",
        ),
    ];
    for (request, status, code) in cases {
        let (actual, body) = person.create(request.clone()).await;
        assert_eq!(
            (actual, body["error"]["code"].as_str()),
            (status, Some(code)),
            "{request}"
        );
    }
    // A 24h change may be negative, and an expiration just within a year is fine.
    let change = with(
        with(crossing_up(1.0), "metric", json!("change_24h")),
        "level",
        json!(-5.5),
    );
    assert_eq!(person.create(change).await.0, 201);
    let expiring = with(
        crossing_up(105.0),
        "expires_at",
        json!(START.unix_ms() + year),
    );
    assert_eq!(person.create(expiring).await.0, 201);
    assert_eq!(person.alerts().await.len(), 2);
}

#[tokio::test]
async fn an_account_keeps_at_most_the_alerts_allowed() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    for _ in 0..MAX_ALERTS {
        person.created(crossing_up(105.0)).await;
    }
    let (status, body) = person.create(crossing_up(105.0)).await;
    assert_eq!(status, 409);
    assert_eq!(body["error"]["code"], "alert_limit_reached");
    // Another account has its own allowance.
    let other = Person::new(&app, "grace@example.com").await;
    assert_eq!(other.create(crossing_up(105.0)).await.0, 201);
}

#[tokio::test]
async fn a_once_alert_fires_on_its_crossing_and_stops() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let id = person
        .created(with(crossing_up(105.0), "message", json!("Take profit")))
        .await;
    // Within the first minute: a dip that stays under the level, the crossing, back under, and a
    // second crossing it no longer sees.
    market.set(at(3), 104.0);
    market.set(at(5), 110.0);
    market.set(at(10), 100.0);
    market.set(at(15), 110.0);
    let events = person.minute(0).await;
    let notifications = of_type(&events, "notification");
    assert_eq!(notifications.len(), 1, "{events:?}");
    let notification = &notifications[0]["notification"];
    assert_eq!(notification["kind"], "alert");
    assert_eq!(notification["alert"], id.as_str());
    assert_eq!(notification["value"], 110.0);
    assert_eq!(notification["level"], 105.0);
    assert_eq!(notification["condition"], "crossing_up");
    assert_eq!(notification["message"], "Take profit");
    assert_eq!(notification["read"], false);
    assert_eq!(
        notification["created_at"],
        (START + at(60)).unix_ms(),
        "fired by the run at the end of the minute"
    );
    // The check sends the alerts as the run left them.
    assert_eq!(events[0]["type"], "alerts");
    let last = &events[0]["alerts"][0];
    assert_eq!(last["status"], "triggered");
    assert_eq!(last["trigger_count"], 1);
    assert_eq!(last["last_value"], 110.0);
    assert_eq!(last["last_triggered_at"], (START + at(60)).unix_ms());
    let page = person.notifications().await;
    assert_eq!(
        page["unread"],
        json!({ "alert": 1, "mention": 0, "delisting": 0 })
    );
    assert_eq!(page["notifications"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn an_every_time_alert_keeps_running_and_fires_at_most_once_a_minute() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let request = with(
        with(crossing_up(105.0), "condition", json!("crossing")),
        "frequency",
        json!("every_time"),
    );
    person.created(request).await;
    market.set(at(5), 110.0);
    market.set(at(10), 100.0);
    market.set(at(20), 110.0);
    let refire = at(5) + REFIRE_INTERVAL;
    market.set(refire + at(5), 100.0);
    // Two minutes: up through 105 in the first, back down in the second, a minute after it fired.
    let mut events = person.minute(0).await;
    let seen = of_type(&events, "notification")[0]["notification"]["id"]
        .as_i64()
        .unwrap();
    events.extend(person.minute(seen).await);
    let values: Vec<_> = of_type(&events, "notification")
        .iter()
        .map(|event| event["notification"]["value"].as_f64().unwrap())
        .collect();
    assert_eq!(values, [110.0, 100.0]);
    let alert = &person.alerts().await[0];
    assert_eq!(alert["status"], "active");
    assert_eq!(alert["trigger_count"], 2);
    assert_eq!(alert["side"], "below");
}

#[tokio::test]
async fn greater_than_fires_at_once_when_the_price_is_already_above() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    person
        .created(with(crossing_up(90.0), "condition", json!("above")))
        .await;
    let events = person.minute(0).await;
    let notifications = of_type(&events, "notification");
    assert_eq!(notifications.len(), 1);
    assert_eq!(
        notifications[0]["notification"]["created_at"],
        (START + at(60)).unix_ms()
    );
}

#[tokio::test]
async fn alerts_on_the_24h_change_and_volume_read_the_ticker() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    // The scripted ticker opened the day at 100 with a volume of 1,000.
    let change = with(
        with(crossing_up(5.0), "metric", json!("change_24h")),
        "level",
        json!(5),
    );
    person.created(change).await;
    let volume = with(
        with(crossing_up(1.0), "metric", json!("volume_24h")),
        "condition",
        json!("below"),
    );
    person.created(with(volume, "level", json!(2_000))).await;
    market.set(at(4), 107.0);
    let events = person.minute(0).await;
    let mut metrics: Vec<_> = of_type(&events, "notification")
        .iter()
        .map(|event| {
            let notification = &event["notification"];
            (
                notification["metric"].as_str().unwrap().to_owned(),
                notification["value"].as_f64().unwrap().round(),
            )
        })
        .collect();
    metrics.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(
        metrics,
        [("change_24h".into(), 7.0), ("volume_24h".into(), 1_000.0)]
    );
}

#[tokio::test]
async fn an_alert_expires_without_firing_and_must_be_edited_to_run_again() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let expires_at = (START + at(30)).unix_ms();
    let id = person
        .created(with(crossing_up(105.0), "expires_at", json!(expires_at)))
        .await;
    market.set(at(40), 110.0);
    let events = person.minute(0).await;
    assert!(of_type(&events, "notification").is_empty());
    assert_eq!(events[0]["alerts"][0]["status"], "expired");
    let (status, body) = person
        .send("POST", &format!("{ALERTS}/{id}/restart"), None)
        .await;
    assert_eq!(status, 409);
    assert_eq!(body["error"]["code"], "alert_expired");
    // Editing with a new expiration arms it again, from the price's current side.
    let later = app.clock.now().unix_ms() + 60_000;
    let (status, edited) = person
        .send(
            "PUT",
            &format!("{ALERTS}/{id}"),
            Some(with(crossing_up(120.0), "expires_at", json!(later))),
        )
        .await;
    assert_eq!(status, 200, "{edited}");
    assert_eq!(edited["status"], "active");
    assert_eq!(edited["level"], 120.0);
    assert_eq!(edited["side"], "below");
    assert_eq!(edited["created_at"], START.unix_ms());
}

#[tokio::test]
async fn listing_reports_an_expiration_before_the_job_records_it() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let expires_at = (START + at(30)).unix_ms();
    person
        .created(with(crossing_up(105.0), "expires_at", json!(expires_at)))
        .await;
    app.clock.advance(at(31));
    assert_eq!(person.alerts().await[0]["status"], "expired");
}

#[tokio::test]
async fn a_triggered_alert_restarts_from_the_current_side() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let id = person.created(crossing_up(105.0)).await;
    market.set(at(5), 110.0);
    person.minute(0).await;
    assert_eq!(person.alerts().await[0]["status"], "triggered");
    let restart = format!("{ALERTS}/{id}/restart");
    let (status, alert) = person.send("POST", &restart, None).await;
    assert_eq!(status, 200, "{alert}");
    assert_eq!(alert["status"], "active");
    // The price is above the level now, so crossing up needs a dip first.
    assert_eq!(alert["side"], "above");
    assert_eq!(alert["trigger_count"], 1, "the history stays");
    // Restarting a running alert changes nothing.
    let (status, again) = person.send("POST", &restart, None).await;
    assert_eq!(status, 200);
    assert_eq!(again["updated_at"], alert["updated_at"]);
}

#[tokio::test]
async fn people_cannot_see_or_change_each_others_alerts() {
    let (app, market) = TestApp::scripted(100.0);
    let ada = Person::new(&app, "ada@example.com").await;
    let grace = Person::new(&app, "grace@example.com").await;
    let id = ada.created(crossing_up(105.0)).await;
    market.set(at(5), 110.0);
    ada.minute(0).await;
    let notification = ada.notifications().await["notifications"][0]["id"]
        .as_i64()
        .unwrap();
    assert!(grace.alerts().await.is_empty());
    assert_eq!(grace.notifications().await["unread"]["alert"], 0);
    let refused = [
        ("PUT", format!("{ALERTS}/{id}"), Some(crossing_up(1.0))),
        ("POST", format!("{ALERTS}/{id}/restart"), None),
        ("DELETE", format!("{ALERTS}/{id}"), None),
    ];
    for (method, path, body) in refused {
        let (status, error) = grace.send(method, &path, body).await;
        assert_eq!(status, 404, "{method} {path}");
        assert_eq!(error["error"]["code"], "unknown_alert");
    }
    let one = format!("{NOTIFICATIONS}/{notification}");
    let (status, error) = grace
        .send("PATCH", &one, Some(json!({ "read": true })))
        .await;
    assert_eq!(
        (status, error["error"]["code"].as_str()),
        (404, Some("unknown_notification"))
    );
    assert_eq!(grace.send("DELETE", &one, None).await.0, 404);
    // Marking and clearing all only touch the person's own.
    assert_eq!(
        grace
            .send("PATCH", NOTIFICATIONS, all_read(&["alert", "mention"]))
            .await
            .0,
        204
    );
    assert_eq!(
        grace
            .send("POST", CLEAR, of_kinds(&["alert", "mention"]))
            .await
            .0,
        204
    );
    assert_eq!(ada.notifications().await["unread"]["alert"], 1);
    // The other person's check sends none of it.
    let events = grace.check(0).await;
    assert!(of_type(&events, "notification").is_empty());
    assert_eq!(events[0]["alerts"], json!([]));
    assert_eq!(ada.alerts().await.len(), 1);
}

#[tokio::test]
async fn malformed_ids_name_nothing() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    for path in [
        format!("{ALERTS}/not-an-id"),
        format!("{ALERTS}/{}", AccountId::new()),
    ] {
        let (status, body) = person.send("DELETE", &path, None).await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (404, Some("unknown_alert"))
        );
    }
    for id in ["0", "-1", "abc", "1.5", "+1"] {
        let (status, body) = person
            .send("DELETE", &format!("{NOTIFICATIONS}/{id}"), None)
            .await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (404, Some("unknown_notification")),
            "{id}"
        );
    }
    for body in [
        json!({ "read": "yes", "kinds": ["alert"] }),
        json!({ "read": true }),
        json!({ "read": true, "kinds": [] }),
        json!({ "read": true, "kinds": ["alert", "alert", "mention", "delisting"] }),
        json!({ "read": true, "kinds": ["bogus"] }),
    ] {
        let (status, _) = person
            .send("PATCH", NOTIFICATIONS, Some(body.clone()))
            .await;
        assert_eq!(status, 400, "{body}");
    }
    for body in [
        json!({}),
        json!({ "kinds": [] }),
        json!({ "kinds": ["bogus"] }),
    ] {
        let (status, _) = person.send("POST", CLEAR, Some(body.clone())).await;
        assert_eq!(status, 400, "{body}");
    }
    let response = app
        .send(
            Request::get(format!("{CHANGES}?after=-1"))
                .header("authorization", format!("Bearer {}", person.token))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
    assert_eq!(response.status(), 400);
}

#[tokio::test]
async fn notifications_are_marked_and_cleared_and_outlive_their_alert() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let request = with(crossing_up(105.0), "frequency", json!("every_time"));
    let first = person
        .created(with(request.clone(), "condition", json!("crossing")))
        .await;
    person.created(request).await;
    market.set(at(5), 110.0);
    market.set(at(70), 100.0);
    person.minute(0).await;
    person.minute(0).await;
    let page = person.notifications().await;
    // Both alerts fired crossing up; the crossing one fired again on the way down.
    assert_eq!(page["unread"]["alert"], 3);
    let ids: Vec<i64> = page["notifications"]
        .as_array()
        .unwrap()
        .iter()
        .map(|notification| notification["id"].as_i64().unwrap())
        .collect();
    assert!(ids.windows(2).all(|pair| pair[0] > pair[1]), "newest first");
    let one = |id: i64| format!("{NOTIFICATIONS}/{id}");
    assert_eq!(
        person
            .send("PATCH", &one(ids[0]), Some(json!({ "read": true })))
            .await
            .0,
        204
    );
    assert_eq!(person.notifications().await["unread"]["alert"], 2);
    assert_eq!(
        person.send("POST", CLEAR, of_kinds(&["alert"])).await.0,
        204
    );
    assert_eq!(
        person.notifications().await["notifications"]
            .as_array()
            .unwrap()
            .len(),
        2,
        "clearing removes only read ones"
    );
    assert_eq!(
        person
            .send("PATCH", NOTIFICATIONS, all_read(&["alert"]))
            .await
            .0,
        204
    );
    assert_eq!(person.notifications().await["unread"]["alert"], 0);
    assert_eq!(person.send("DELETE", &one(ids[1]), None).await.0, 204);
    assert_eq!(person.send("DELETE", &one(ids[1]), None).await.0, 404);
    // Deleting an alert keeps its notifications, without the link.
    assert_eq!(
        person
            .send("DELETE", &format!("{ALERTS}/{first}"), None)
            .await
            .0,
        204
    );
    let left = person.notifications().await;
    let left = left["notifications"].as_array().unwrap();
    assert_eq!(left.len(), 1);
    assert!(left[0].get("alert").is_none() || left[0]["alert"] != first.as_str());
    assert_eq!(
        person
            .send("DELETE", &format!("{ALERTS}/{first}"), None)
            .await
            .0,
        404
    );
}

#[tokio::test]
async fn every_tab_hears_of_a_trigger_that_is_recorded_once() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    person.created(crossing_up(105.0)).await;
    market.set(at(5), 110.0);
    let first = person.minute(0).await;
    // A second tab, opened later, still hears of it from its cursor.
    let second = person.check(0).await;
    assert_eq!(of_type(&first, "notification").len(), 1);
    assert_eq!(of_type(&second, "notification").len(), 1);
    let seen = of_type(&first, "notification")[0]["notification"]["id"]
        .as_i64()
        .unwrap();
    assert!(of_type(&person.check(seen).await, "notification").is_empty());
    assert_eq!(app.notifications.count(), 1);
}

#[tokio::test]
async fn a_write_computed_from_an_older_revision_records_nothing() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    person.created(crossing_up(105.0)).await;
    let owner = owner_of(&app, "ada@example.com").await;
    let alert = app.alerts.alerts(owner).await.unwrap().remove(0);
    let notification = alert.notice(110.0);
    // Two runs evaluated revision 0; only the first write lands, with its notification.
    for expected in [true, false] {
        let written = app
            .alerts
            .update_alert(&alert, Some(&notification))
            .await
            .unwrap();
        assert_eq!(written, expected);
    }
    assert_eq!(app.notifications.count(), 1);
}

#[tokio::test]
async fn checks_and_the_notification_center_carry_mentions_with_alerts() {
    let (app, market) = TestApp::scripted(100.0);
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    ada.created(crossing_up(105.0)).await;
    let (status, room) = bob
        .send("POST", "/v1/chat/rooms", Some(json!({ "name": "Desk" })))
        .await;
    assert_eq!(status, 201, "{room}");
    let messages = format!("/v1/chat/rooms/{}/messages", room["id"].as_str().unwrap());
    let (status, posted) = bob
        .send(
            "POST",
            &messages,
            Some(json!({ "body": "@ada   you see\nthis?" })),
        )
        .await;
    assert_eq!(status, 201, "{posted}");
    market.set(at(5), 110.0);
    // One check sends both kinds, in the order they happened, from one sequence of ids.
    let events = ada.minute(0).await;
    let sent: Vec<&Value> = of_type(&events, "notification")
        .into_iter()
        .map(|event| &event["notification"])
        .collect();
    let kinds: Vec<&str> = sent.iter().map(|n| n["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["mention", "alert"], "{events:?}");
    let mention = sent[0];
    assert_eq!(mention["room"], room["id"]);
    assert_eq!(mention["room_name"], "Desk");
    assert_eq!(mention["message"], posted["id"]);
    assert_eq!(mention["author"], json!({ "name": "bob" }));
    assert_eq!(mention["excerpt"], "@ada you see this?");
    assert_eq!(mention["read"], false);
    assert_eq!(mention["created_at"], START.unix_ms());
    let (first, second) = (
        sent[0]["id"].as_i64().unwrap(),
        sent[1]["id"].as_i64().unwrap(),
    );
    assert!(first < second);
    // A tab that saw the mention hears only of the alert.
    let later = ada.check(first).await;
    let later = of_type(&later, "notification");
    assert_eq!(later.len(), 1);
    assert_eq!(later[0]["notification"]["kind"], "alert");
    // The center lists both, newest first, and counts each kind over all of them.
    let page = ada.notifications().await;
    assert_eq!(
        page["unread"],
        json!({ "alert": 1, "mention": 1, "delisting": 0 })
    );
    assert_eq!(page["notifications"][0]["kind"], "alert");
    assert_eq!(page["notifications"][1]["kind"], "mention");
    // Bob, who wrote it, has nothing.
    assert_eq!(
        bob.notifications().await["unread"],
        json!({ "alert": 0, "mention": 0, "delisting": 0 })
    );
    // Marking, clearing and deleting work across kinds.
    let one = |id: i64| format!("{NOTIFICATIONS}/{id}");
    assert_eq!(
        ada.send("PATCH", &one(first), Some(json!({ "read": true })))
            .await
            .0,
        204
    );
    assert_eq!(
        ada.notifications().await["unread"],
        json!({ "alert": 1, "mention": 0, "delisting": 0 })
    );
    // Marking and clearing all touch only the kinds listed: the ones the person sees.
    assert_eq!(ada.send("POST", CLEAR, of_kinds(&["alert"])).await.0, 204);
    assert_eq!(
        ada.notifications().await["notifications"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        ada.send("PATCH", NOTIFICATIONS, all_read(&["mention"]))
            .await
            .0,
        204
    );
    assert_eq!(
        ada.notifications().await["unread"],
        json!({ "alert": 1, "mention": 0, "delisting": 0 })
    );
    assert_eq!(ada.send("POST", CLEAR, of_kinds(&["mention"])).await.0, 204);
    let page = ada.notifications().await;
    assert_eq!(page["notifications"].as_array().unwrap().len(), 1);
    assert_eq!(page["notifications"][0]["kind"], "alert");
    assert_eq!(page["unread"]["alert"], 1);
    assert_eq!(ada.send("DELETE", &one(second), None).await.0, 204);
    assert!(
        ada.notifications().await["notifications"]
            .as_array()
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn notification_outages_answer_in_their_own_words() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    app.notifications.set_unavailable(true);
    let (status, body) = person.send("GET", NOTIFICATIONS, None).await;
    assert_eq!(status, 503);
    assert_eq!(
        body["error"]["message"],
        "Notifications are unavailable right now. Try again later."
    );
    // Alerts themselves go on.
    assert_eq!(person.send("GET", ALERTS, None).await.0, 200);
}

#[tokio::test]
async fn storage_outages_answer_in_alerts_words() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    app.alerts.set_unavailable(true);
    let (status, body) = person.send("GET", ALERTS, None).await;
    assert_eq!(status, 503);
    assert_eq!(
        body["error"]["message"],
        "Alerts are unavailable right now. Try again later."
    );
    assert_eq!(person.create(crossing_up(105.0)).await.0, 503);
}

/// The person's account id, for tests that reach the store.
async fn owner_of(app: &TestApp, email: &str) -> AccountId {
    let email = EmailAddress::parse(email).unwrap();
    app.store
        .account_by_email(&email)
        .await
        .unwrap()
        .unwrap()
        .id
}

#[tokio::test]
async fn an_edit_keeps_triggers_recorded_around_it() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    person.created(crossing_up(105.0)).await;
    let owner = owner_of(&app, "ada@example.com").await;
    let read = app.alerts.alerts(owner).await.unwrap().remove(0);
    let now = app.clock.now();
    // The job records a trigger, then the person's edit (read before it) lands.
    let fired = AlertRecord {
        trigger_count: 1,
        last_triggered_at: Some(now),
        last_value: Some(110.0),
        ..read.clone()
    };
    assert!(
        app.alerts
            .update_alert(&fired, Some(&read.notice(110.0)))
            .await
            .unwrap()
    );
    let mut definition = read.definition.clone();
    definition.level = 120.0;
    assert!(
        app.alerts
            .edit_alert(owner, read.id, &definition, Some(AlertSide::Below), now)
            .await
            .unwrap()
    );
    let edited = app.alerts.alerts(owner).await.unwrap().remove(0);
    assert_eq!(edited.definition.level, 120.0);
    assert_eq!((edited.trigger_count, edited.last_value), (1, Some(110.0)));
    // A run's write computed before the edit is refused, with its notification.
    let stale = AlertRecord {
        revision: read.revision.next(),
        trigger_count: 2,
        ..fired
    };
    assert!(
        !app.alerts
            .update_alert(&stale, Some(&read.notice(111.0)))
            .await
            .unwrap()
    );
    assert_eq!(app.notifications.count(), 1);
    assert!(
        !app.alerts
            .edit_alert(AccountId::new(), read.id, &definition, None, now)
            .await
            .unwrap()
    );
}

#[tokio::test]
async fn a_market_outage_holds_back_alerts_but_not_mentions() {
    let (app, market) = TestApp::scripted(100.0);
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    ada.created(crossing_up(105.0)).await;
    let (status, room) = bob
        .send("POST", "/v1/chat/rooms", Some(json!({ "name": "Desk" })))
        .await;
    assert_eq!(status, 201, "{room}");
    let messages = format!("/v1/chat/rooms/{}/messages", room["id"].as_str().unwrap());
    let (status, posted) = bob
        .send("POST", &messages, Some(json!({ "body": "@ada look" })))
        .await;
    assert_eq!(status, 201, "{posted}");
    market.set(at(5), 110.0);
    market.set_unavailable(true);
    let report = app.minute().await;
    assert!(report.blind);
    assert_eq!(report.rows(), 0);
    let events = ada.check(0).await;
    let kinds: Vec<&Value> = of_type(&events, "notification")
        .iter()
        .map(|event| &event["notification"]["kind"])
        .collect();
    assert_eq!(kinds, ["mention"]);
    assert_eq!(ada.alerts().await[0]["status"], "active");
    // Once the market answers again, the alert fires.
    market.set_unavailable(false);
    let seen = of_type(&events, "notification")[0]["notification"]["id"]
        .as_i64()
        .unwrap();
    let events = ada.minute(seen).await;
    let kinds: Vec<&Value> = of_type(&events, "notification")
        .iter()
        .map(|event| &event["notification"]["kind"])
        .collect();
    assert_eq!(kinds, ["alert"]);
}

#[tokio::test]
async fn alerts_need_market_data_to_be_created_or_evaluated() {
    let app = TestApp::without_providers();
    let token = app.sign_up("ada@example.com").await;
    let (status, body) = app
        .authorized_json("POST", ALERTS, &token, Some(crossing_up(105.0)))
        .await;
    assert_eq!(status, 503);
    assert_eq!(
        body["error"]["message"],
        "Market data is unavailable right now. Try again later."
    );
    // Tabs still check, for notifications; the list does not need prices.
    let response = app
        .send(
            Request::get(CHANGES)
                .header("authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
    assert_eq!(response.status(), 200);
    assert_eq!(
        app.authorized_json("GET", ALERTS, &token, None).await.0,
        200
    );
}

fn selection(ids: &[&str]) -> Value {
    json!({ "alerts": ids })
}

fn statuses(alerts: &[Value]) -> Vec<(String, String)> {
    alerts
        .iter()
        .map(|alert| {
            (
                alert["id"].as_str().unwrap().to_owned(),
                alert["status"].as_str().unwrap().to_owned(),
            )
        })
        .collect()
}

#[tokio::test]
async fn listed_alerts_restart_together_from_the_current_side() {
    let (app, market) = TestApp::scripted(100.0);
    let ada = Person::new(&app, "ada@example.com").await;
    let grace = Person::new(&app, "grace@example.com").await;
    let first = ada.created(crossing_up(105.0)).await;
    let second = ada
        .created(with(crossing_up(108.0), "condition", json!("above")))
        .await;
    let running = ada.created(crossing_up(200.0)).await;
    let expiring = ada
        .created(with(
            crossing_up(300.0),
            "expires_at",
            json!((START + at(30)).unix_ms()),
        ))
        .await;
    let unlisted = ada.created(crossing_up(106.0)).await;
    let theirs = grace.created(crossing_up(105.0)).await;
    market.set(at(5), 110.0);
    app.minute().await;
    let before = ada.alerts().await;
    let running_before = before.iter().find(|alert| alert["id"] == running).unwrap();
    let (status, body) = ada
        .send(
            "POST",
            RESTART,
            Some(selection(&[
                &first,
                &second,
                &second,
                &running,
                &expiring,
                &theirs,
                &AccountId::new().to_string(),
            ])),
        )
        .await;
    assert_eq!(status, 200, "{body}");
    let listed = body["alerts"].as_array().unwrap();
    // Every listed alert of hers, newest first, once each; Grace's and unknown ids are left out.
    assert_eq!(
        statuses(listed),
        [
            (expiring.clone(), "expired".into()),
            (running.clone(), "active".into()),
            (second.clone(), "active".into()),
            (first.clone(), "active".into()),
        ]
    );
    // The crossing starts from the price's side; greater than starts from none, as single
    // restarts do. The history stays.
    assert_eq!(listed[3]["side"], "above");
    assert!(listed[2].get("side").is_none());
    assert_eq!(listed[3]["trigger_count"], 1);
    assert_eq!(listed[1]["updated_at"], running_before["updated_at"]);
    // Unlisted and other people's alerts stay as they were.
    let after = ada.alerts().await;
    let unlisted = after.iter().find(|alert| alert["id"] == unlisted).unwrap();
    assert_eq!(unlisted["status"], "triggered");
    assert_eq!(grace.alerts().await[0]["status"], "triggered");
    // A check sends the alerts as restarted.
    let events = ada.check(0).await;
    let sent = &of_type(&events, "alerts")[0]["alerts"];
    let restarted = sent
        .as_array()
        .unwrap()
        .iter()
        .find(|alert| alert["id"] == first)
        .unwrap();
    assert_eq!(restarted["status"], "active");
}

#[tokio::test]
async fn a_market_outage_restarts_nothing() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let first = person.created(crossing_up(105.0)).await;
    let second = person.created(crossing_up(106.0)).await;
    market.set(at(5), 110.0);
    person.minute(0).await;
    let before = person.alerts().await;
    market.set_unavailable(true);
    let (status, body) = person
        .send("POST", RESTART, Some(selection(&[&first, &second])))
        .await;
    assert_eq!(status, 503, "{body}");
    assert_eq!(
        body["error"]["message"],
        "Market data is unavailable right now. Try again later."
    );
    assert_eq!(person.alerts().await, before);
    // Running and expired alerts need no prices, so nothing is read for them.
    market.set_unavailable(false);
    person
        .send("POST", RESTART, Some(selection(&[&first])))
        .await;
    market.set_unavailable(true);
    let (status, body) = person
        .send("POST", RESTART, Some(selection(&[&first])))
        .await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["alerts"][0]["status"], "active");
}

#[tokio::test]
async fn a_restart_computed_from_an_older_revision_changes_nothing() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    person.created(crossing_up(105.0)).await;
    market.set(at(5), 110.0);
    person.minute(0).await;
    let owner = owner_of(&app, "ada@example.com").await;
    let alert = app.alerts.alerts(owner).await.unwrap().remove(0);
    let restart = |revision| Restart {
        id: alert.id,
        revision,
        side: None,
    };
    let now = app.clock.now();
    // Another account, or a revision the alert has moved past, writes nothing.
    app.alerts
        .restart_alerts(AccountId::new(), &[restart(alert.revision)], now)
        .await
        .unwrap();
    app.alerts
        .restart_alerts(
            owner,
            &[restart(Revision::new(alert.revision.get() - 1).unwrap())],
            now,
        )
        .await
        .unwrap();
    assert_eq!(app.alerts.alerts(owner).await.unwrap()[0], alert);
    app.alerts
        .restart_alerts(owner, &[restart(alert.revision)], now)
        .await
        .unwrap();
    let restarted = app.alerts.alerts(owner).await.unwrap().remove(0);
    assert_eq!(restarted.revision, alert.revision.next());
}

#[tokio::test]
async fn listed_alerts_are_deleted_together_and_their_notifications_stay() {
    let (app, market) = TestApp::scripted(100.0);
    let ada = Person::new(&app, "ada@example.com").await;
    let grace = Person::new(&app, "grace@example.com").await;
    let first = ada.created(crossing_up(105.0)).await;
    let second = ada.created(crossing_up(106.0)).await;
    let kept = ada.created(crossing_up(107.0)).await;
    let theirs = grace.created(crossing_up(105.0)).await;
    market.set(at(5), 110.0);
    ada.minute(0).await;
    let body = selection(&[
        &first,
        &second,
        &first,
        &theirs,
        &AccountId::new().to_string(),
    ]);
    let (status, _) = ada.send("POST", DELETE, Some(body.clone())).await;
    assert_eq!(status, 204);
    let left = ada.alerts().await;
    assert_eq!(statuses(&left), [(kept.clone(), "triggered".into())]);
    assert_eq!(grace.alerts().await.len(), 1, "only her own go");
    // The three triggers stay, the deleted alerts' without their link.
    let page = ada.notifications().await;
    let notifications = page["notifications"].as_array().unwrap();
    assert_eq!(notifications.len(), 3);
    let linked: Vec<&Value> = notifications
        .iter()
        .filter_map(|notification| notification.get("alert"))
        .collect();
    assert_eq!(linked, [&json!(kept)]);
    // Nothing left to delete is still done.
    assert_eq!(ada.send("POST", DELETE, Some(body)).await.0, 204);
    // A check sends what is left.
    let events = ada.check(0).await;
    assert_eq!(
        of_type(&events, "alerts")[0]["alerts"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[tokio::test]
async fn people_cannot_restart_or_delete_each_others_alerts_together() {
    let (app, market) = TestApp::scripted(100.0);
    let ada = Person::new(&app, "ada@example.com").await;
    let grace = Person::new(&app, "grace@example.com").await;
    let id = ada.created(crossing_up(105.0)).await;
    market.set(at(5), 110.0);
    ada.minute(0).await;
    let before = ada.alerts().await;
    let (status, body) = grace.send("POST", RESTART, Some(selection(&[&id]))).await;
    assert_eq!((status, body), (200, json!({ "alerts": [] })));
    assert_eq!(
        grace.send("POST", DELETE, Some(selection(&[&id]))).await.0,
        204
    );
    assert_eq!(ada.alerts().await, before);
    assert_eq!(before[0]["status"], "triggered");
}

#[tokio::test]
async fn malformed_selections_are_refused() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let id = person.created(crossing_up(105.0)).await;
    let too_many: Vec<String> = (0..=MAX_ALERTS)
        .map(|_| AccountId::new().to_string())
        .collect();
    let cases = [
        json!({ "alerts": [] }),
        json!({ "alerts": too_many }),
        json!({ "alerts": ["not-an-id"] }),
        json!({ "alerts": [id.to_uppercase()] }),
        json!({ "alerts": [1] }),
        json!({ "alerts": id }),
        json!({}),
        json!({ "alerts": [id], "all": true }),
        json!([id]),
    ];
    for path in [RESTART, DELETE] {
        for body in &cases {
            let (status, error) = person.send("POST", path, Some(body.clone())).await;
            assert_eq!(
                (status, error["error"]["code"].as_str()),
                (400, Some("invalid_request")),
                "{path} {body}"
            );
        }
        let (status, _) = person.send("POST", path, None).await;
        assert_eq!(status, 400, "{path} without a body");
    }
    assert_eq!(person.alerts().await.len(), 1);
    // As many ids as an account may keep is fine.
    let most: Vec<String> = (0..MAX_ALERTS)
        .map(|_| AccountId::new().to_string())
        .collect();
    assert_eq!(
        person
            .send("POST", DELETE, Some(json!({ "alerts": most })))
            .await
            .0,
        204
    );
}

#[tokio::test]
async fn running_alerts_are_told_once_when_their_market_is_delisted() {
    let (app, _) = TestApp::scripted(100.0);
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let running = ada
        .created(with(crossing_up(105.0), "message", json!("Breakout")))
        .await;
    // Bob's alert fires at once and stops: a stopped alert is not told.
    bob.created(with(crossing_up(90.0), "condition", json!("above")))
        .await;
    bob.minute(0).await;
    let btc = InstrumentId::parse("BTC-PERP").unwrap();
    let delisted_at = app.clock.now();
    let now = delisted_at + at(60);
    let delisting = [Delisting {
        instrument: btc.clone(),
        at: delisted_at,
    }];
    assert_eq!(notify_delisted(&*app.alerts, &delisting, now).await, Ok(1));
    // Later catalog runs report the same delisting; nothing more is stored.
    assert_eq!(
        notify_delisted(&*app.alerts, &delisting, now + at(300)).await,
        Ok(0)
    );

    let events = ada.check(0).await;
    let sent = of_type(&events, "notification");
    assert_eq!(sent.len(), 1);
    let notification = &sent[0]["notification"];
    assert_eq!(notification["kind"], "delisting");
    assert_eq!(notification["alert"], running.as_str());
    assert_eq!(notification["instrument"], "BTC-PERP");
    assert_eq!(notification["message"], "Breakout");
    assert_eq!(notification["value"], Value::Null);
    assert_eq!(notification["created_at"], now.unix_ms());
    let listed = ada.notifications().await;
    assert_eq!(listed["notifications"][0]["kind"], "delisting");
    assert_eq!(listed["unread"]["delisting"], 1);
    assert_eq!(listed["unread"]["alert"], 0);
    // The alert keeps running, for the market's return.
    assert_eq!(ada.alerts().await[0]["status"], "active");
    // Bob has only his trigger, which says so.
    let bobs = bob.notifications().await;
    assert_eq!(bobs["notifications"].as_array().unwrap().len(), 1);
    assert_eq!(bobs["notifications"][0]["kind"], "alert");
    assert_eq!(bobs["notifications"][0]["value"], 100.0);

    // Listed again and delisted again: told again.
    let again = [Delisting {
        instrument: btc,
        at: now + at(3_600),
    }];
    assert_eq!(
        notify_delisted(&*app.alerts, &again, now + at(3_660)).await,
        Ok(1)
    );
}

#[tokio::test]
async fn a_quiet_check_reads_one_version_and_everything_only_when_it_moved() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    for _ in 0..20 {
        person.created(crossing_up(105.0)).await;
    }
    // The first check reads everything; quiet ones read the version alone.
    let first = person.changes(0, None).await;
    assert_eq!(first["alerts"].as_array().unwrap().len(), 20);
    let version = first["version"].as_i64().unwrap();
    for _ in 0..10 {
        let quiet = person.changes(0, Some(version)).await;
        assert_eq!(
            quiet,
            json!({ "version": version, "notifications": [], "more": false })
        );
    }
    // What each read costs in rows: tests/harness/stream-reads.test.mjs.
    assert_eq!(
        app.alerts.reads(),
        AlertReads {
            versions: 10,
            watches: 1
        }
    );
    // A quiet minute of the job changes nothing a tab would read again.
    app.minute().await;
    assert!(
        person
            .changes(0, Some(version))
            .await
            .get("alerts")
            .is_none()
    );
}

#[tokio::test]
async fn a_change_from_another_device_moves_the_version() {
    let (app, _) = TestApp::scripted(100.0);
    let ada = Person::new(&app, "ada@example.com").await;
    let bob = Person::new(&app, "bob@example.com").await;
    let version = ada.changes(0, None).await["version"].as_i64().unwrap();

    let alert = ada.created(crossing_up(105.0)).await;
    let changed = ada.changes(0, Some(version)).await;
    assert_eq!(changed["alerts"][0]["id"], json!(alert));
    let version = changed["version"].as_i64().unwrap();

    let path = format!("{ALERTS}/{alert}");
    assert_eq!(
        ada.send("PUT", &path, Some(crossing_up(110.0))).await.0,
        200
    );
    let changed = ada.changes(0, Some(version)).await;
    assert_eq!(changed["alerts"][0]["level"], 110.0);
    let version = changed["version"].as_i64().unwrap();

    // A mention moves it too, and arrives with the alerts.
    let (_, room) = bob
        .send("POST", "/v1/chat/rooms", Some(json!({ "name": "Desk" })))
        .await;
    let messages = format!("/v1/chat/rooms/{}/messages", room["id"].as_str().unwrap());
    bob.send("POST", &messages, Some(json!({ "body": "@ada look" })))
        .await;
    let changed = ada.changes(0, Some(version)).await;
    assert_eq!(changed["notifications"][0]["kind"], "mention");
    let version = changed["version"].as_i64().unwrap();

    assert_eq!(ada.send("DELETE", &path, None).await.0, 204);
    assert_eq!(ada.changes(0, Some(version)).await["alerts"], json!([]));
}

#[tokio::test]
async fn two_runs_and_two_tabs_record_and_hear_of_one_trigger_once() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let other = Person::new(&app, "grace@example.com").await;
    person.created(crossing_up(105.0)).await;
    let tabs = [person.changes(0, None).await, person.changes(0, None).await];
    let theirs = other.changes(0, None).await;
    market.set(at(5), 110.0);
    app.clock.advance(at(60));
    // Two runs of the same minute, as a late run overlapping the next would: one records it.
    let (first, second) = tokio::join!(app.run_alerts(), app.run_alerts());
    assert_eq!(first.unwrap().triggered + second.unwrap().triggered, 1);
    assert_eq!(app.notifications.count(), 1);
    for tab in tabs {
        let version = tab["version"].as_i64();
        let changed = person.changes(0, version).await;
        assert_eq!(changed["alerts"][0]["status"], "triggered");
        let seen = changed["notifications"][0]["id"].as_i64().unwrap();
        assert_eq!(changed["notifications"].as_array().unwrap().len(), 1);
        let again = person.changes(seen, changed["version"].as_i64()).await;
        assert_eq!(again["notifications"], json!([]));
    }
    let version = theirs["version"].as_i64();
    assert_eq!(other.changes(0, version).await["notifications"], json!([]));
}

#[tokio::test]
async fn a_backlog_arrives_a_page_at_a_time() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    for _ in 0..MAX_ALERTS {
        person.created(crossing_up(105.0)).await;
    }
    market.set(at(0), 110.0);
    assert_eq!(app.minute().await.triggered, u64::from(MAX_ALERTS));
    let mut seen = Vec::new();
    let mut after = 0;
    loop {
        let page = person.changes(after, None).await;
        let ids: Vec<i64> = page["notifications"]
            .as_array()
            .unwrap()
            .iter()
            .map(|notification| notification["id"].as_i64().unwrap())
            .collect();
        assert!(ids.len() <= CHECK_BATCH as usize);
        seen.extend(&ids);
        after = *seen.last().unwrap();
        if page["more"] == false {
            break;
        }
    }
    assert_eq!(seen.len(), MAX_ALERTS as usize);
    assert!(seen.windows(2).all(|pair| pair[0] < pair[1]));
}

#[tokio::test]
async fn a_run_writes_at_most_its_share_and_the_next_goes_on() {
    let (app, market) = TestApp::scripted(100.0);
    let people = [
        Person::new(&app, "ada@example.com").await,
        Person::new(&app, "bob@example.com").await,
        Person::new(&app, "grace@example.com").await,
    ];
    for person in &people {
        for _ in 0..MAX_ALERTS {
            person.created(crossing_up(105.0)).await;
        }
    }
    let armed = 3 * MAX_ALERTS as usize;
    market.set(at(0), 110.0);
    let first = app.minute().await;
    assert_eq!(first.armed, armed as u64);
    assert_eq!(first.due, armed);
    assert_eq!(first.triggered, MAX_WRITES as u64);
    assert_eq!(first.deferred, armed - MAX_WRITES);
    assert_eq!(
        first.rows(),
        MAX_WRITES as u64 * dexera_api::budget::ROWS_PER_TRIGGER
    );
    let second = app.minute().await;
    assert_eq!(second.triggered, (armed - MAX_WRITES) as u64);
    assert_eq!(app.notifications.count(), armed);
    assert_eq!(app.minute().await, job::Report::default());
}

#[tokio::test]
async fn a_quiet_minute_reads_no_alert_and_a_reached_level_reads_its_side_alone() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    for level in [105.0, 110.0, 120.0] {
        person.created(crossing_up(level)).await;
    }
    for level in [90.0, 95.0] {
        person
            .created(with(
                crossing_up(level),
                "condition",
                json!("crossing_down"),
            ))
            .await;
    }
    market.set(at(0), 101.0);
    let quiet = app.minute().await;
    assert_eq!((quiet.armed, quiet.due, quiet.triggered), (5, 0, 0));
    // Up to 110 within the minute: the two levels it reached are read, the rest are not.
    market.set(at(60 + 20), 110.0);
    market.set(at(60 + 40), 101.0);
    let reached = app.minute().await;
    assert_eq!((reached.armed, reached.due, reached.triggered), (5, 2, 1));
}

#[tokio::test]
async fn a_spike_within_the_minute_fires_and_reports_its_extreme() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    person.created(crossing_up(105.0)).await;
    // Up through the level and back within the minute: the run at its end sees only 100 now.
    market.set(at(20), 107.5);
    market.set(at(40), 100.0);
    let events = person.minute(0).await;
    let sent = of_type(&events, "notification");
    assert_eq!(sent.len(), 1, "{events:?}");
    assert_eq!(sent[0]["notification"]["value"], 107.5);
    // Crossing down below 95 and back, on an alert of the other direction, the same.
    person
        .created(with(crossing_up(95.0), "condition", json!("crossing_down")))
        .await;
    app.clock.advance(at(60));
    let now = START.until(app.clock.now());
    market.set(now + at(10), 94.0);
    market.set(now + at(20), 100.0);
    let events = person.minute(0).await;
    let values: Vec<_> = of_type(&events, "notification")
        .iter()
        .map(|event| event["notification"]["value"].as_f64().unwrap())
        .collect();
    assert_eq!(values, [107.5, 94.0]);
}

#[tokio::test]
async fn prices_from_before_an_alert_was_set_never_fire_it() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    // A spike, then the person sets an alert half a minute in, back under its level.
    market.set(at(10), 110.0);
    market.set(at(20), 100.0);
    app.clock.advance(at(30));
    person.created(crossing_up(105.0)).await;
    app.clock.advance(at(30));
    let report = app.run_alerts().await.unwrap();
    assert_eq!((report.armed, report.triggered), (1, 0));
    assert_eq!(person.alerts().await[0]["status"], "active");
    // The next minute's spike fires it.
    market.set(at(80), 106.0);
    market.set(at(90), 100.0);
    assert_eq!(app.minute().await.triggered, 1);
}

#[tokio::test]
async fn a_signed_out_tab_is_refused_and_another_device_goes_on() {
    let (app, _) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    app.clock.advance(Exact::ResendCode.quota().per);
    let second = app.sign_in_with_code("ada@example.com").await;
    person.changes(0, None).await;
    let signed_out = app
        .authorized_json("DELETE", "/v1/auth/session", &person.token, None)
        .await;
    assert_eq!(signed_out.0, 204);
    let (status, _) = person.send("GET", CHANGES, None).await;
    assert_eq!(status, 401);
    let person = Person {
        app: &app,
        token: second,
    };
    assert!(person.changes(0, None).await["alerts"].is_array());
}

#[tokio::test]
async fn a_storage_failure_stops_a_run_and_the_next_resumes() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    person.created(crossing_up(105.0)).await;
    app.alerts.set_unavailable(true);
    market.set(at(5), 110.0);
    app.clock.advance(at(60));
    assert!(app.run_alerts().await.is_err());
    let (status, body) = person.send("GET", CHANGES, None).await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (503, Some("unavailable"))
    );
    app.alerts.set_unavailable(false);
    let resumed = person.minute(0).await;
    assert_eq!(of_type(&resumed, "notification").len(), 1);
    assert_eq!(app.notifications.count(), 1);
}

#[tokio::test]
async fn a_run_that_reads_no_price_writes_expiries_alone() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    let expiring = with(
        crossing_up(105.0),
        "expires_at",
        json!((START + at(30)).unix_ms()),
    );
    person.created(expiring).await;
    person.created(crossing_up(105.0)).await;
    market.set(at(5), 110.0);
    market.set_unavailable(true);
    let report = app.minute().await;
    assert!(report.blind);
    // The expiry needs no price, so a tab sees it even while prices are down.
    assert_eq!((report.triggered, report.changed), (0, 1));
    assert_eq!(report.rows(), dexera_api::budget::ROWS_PER_CHANGE);
    assert_eq!(app.notifications.count(), 0);
    assert_eq!(
        person
            .alerts()
            .await
            .iter()
            .filter(|alert| alert["status"] == "expired")
            .count(),
        1
    );
    // Once prices return, the run catches up on the crossing.
    market.set_unavailable(false);
    let report = app.minute().await;
    assert_eq!((report.triggered, report.changed), (1, 0));
    // With nothing armed, prices do not matter.
    let app = TestApp::scripted(100.0).0;
    assert_eq!(app.minute().await, job::Report::default());
}

#[tokio::test]
async fn funding_rate_and_open_interest_alerts_fire_on_perpetuals_and_refuse_spot() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;

    // Spot instruments refuse funding_rate and open_interest alerts.
    for (metric, level) in [("funding_rate", 0.01), ("open_interest", 500_000_000.0)] {
        let (status, body) = person
            .create(json!({
                "instrument": ScriptedMarket::SPOT,
                "metric": metric,
                "condition": "above",
                "level": level,
                "frequency": "once",
            }))
            .await;
        assert_eq!(status, 400, "{metric}");
        assert_eq!(
            body["error"]["code"], "unsupported_alert_metric",
            "{metric}"
        );
    }

    // Funding rate outside [-10%, 10%] is rejected as an invalid level.
    let (status, body) = person
        .create(json!({
            "instrument": ScriptedMarket::INSTRUMENT,
            "metric": "funding_rate",
            "condition": "above",
            "level": 12.0,
            "frequency": "once",
        }))
        .await;
    assert_eq!(status, 400);
    assert_eq!(body["error"]["code"], "invalid_alert_level");

    // Funding starts at 0.0001 (0.01%/hr); alert on crossing below 0% (negative flip).
    let funding_id = person
        .created(json!({
            "instrument": ScriptedMarket::INSTRUMENT,
            "metric": "funding_rate",
            "condition": "crossing_down",
            "level": 0.0,
            "frequency": "once",
            "message": "Funding flipped negative",
        }))
        .await;
    // Open interest starts at $1B; alert on crossing above $1.5B.
    let oi_id = person
        .created(json!({
            "instrument": ScriptedMarket::INSTRUMENT,
            "metric": "open_interest",
            "condition": "crossing_up",
            "level": 1_500_000_000.0,
            "frequency": "once",
            "message": "OI breakout",
        }))
        .await;

    market.set_funding(at(4), -0.0002); // -0.02%/hr
    market.set_open_interest(at(6), 1_750_000_000.0);

    let events = person.minute(0).await;
    let notifications = of_type(&events, "notification");
    assert_eq!(notifications.len(), 2, "{events:?}");
    let funding_notice = &notifications[0]["notification"];
    assert_eq!(funding_notice["alert"], funding_id.as_str());
    assert_eq!(funding_notice["metric"], "funding_rate");
    assert!((funding_notice["value"].as_f64().unwrap() - -0.02).abs() < 1e-9);
    assert_eq!(funding_notice["message"], "Funding flipped negative");

    let oi_notice = &notifications[1]["notification"];
    assert_eq!(oi_notice["alert"], oi_id.as_str());
    assert_eq!(oi_notice["metric"], "open_interest");
    assert_eq!(oi_notice["value"], 1_750_000_000.0);
    assert_eq!(oi_notice["message"], "OI breakout");
}

#[tokio::test]
async fn a_run_that_reads_prices_but_no_statistics_says_so() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    person.created(crossing_up(105.0)).await;
    person
        .created(json!({
            "instrument": ScriptedMarket::INSTRUMENT,
            "metric": "funding_rate",
            "condition": "crossing_down",
            "level": 0.0,
            "frequency": "once",
        }))
        .await;
    market.set(at(5), 110.0);
    market.set_funding(at(5), -0.0002);
    market.set_statistics_unavailable(true);
    let report = app.minute().await;
    // The price alert still fires; the funding alert waits, and the run says why.
    assert!(!report.blind);
    assert!(report.tickers_blind);
    assert_eq!(report.triggered, 1);
    market.set_statistics_unavailable(false);
    let report = app.minute().await;
    assert!(!report.tickers_blind);
    assert_eq!(report.triggered, 1);
}

#[tokio::test]
async fn a_spike_a_run_could_not_write_fires_on_the_next() {
    let (app, market) = TestApp::scripted(100.0);
    let people = [
        Person::new(&app, "ada@example.com").await,
        Person::new(&app, "bob@example.com").await,
        Person::new(&app, "grace@example.com").await,
    ];
    for person in &people {
        for _ in 0..MAX_ALERTS {
            person.created(crossing_up(105.0)).await;
        }
    }
    // A greater than alert below the price only records its side: it waits for the fires.
    Person::new(&app, "linus@example.com")
        .await
        .created(with(crossing_up(95.0), "condition", json!("below")))
        .await;
    let armed = 3 * MAX_ALERTS as usize;
    // Up through every level and back within the minute.
    market.set(at(20), 110.0);
    market.set(at(40), 100.0);
    let first = app.minute().await;
    assert_eq!(first.triggered, MAX_WRITES as u64);
    assert_eq!(first.changed, 0);
    assert_eq!(first.deferred, armed + 1 - MAX_WRITES);
    // The price is back under the level, but the minute that crossed it still counts for the
    // alerts left unwritten.
    let second = app.minute().await;
    assert_eq!(second.triggered, (armed - MAX_WRITES) as u64);
    assert_eq!(second.changed, 1);
    assert_eq!(app.notifications.count(), armed);
}

#[tokio::test]
async fn alerts_that_cannot_change_never_crowd_out_one_that_fires() {
    let (app, market) = TestApp::scripted(100.0);
    let person = Person::new(&app, "ada@example.com").await;
    // Greater than, exactly at the volume, which holds: no side, and none until it moves.
    let on_level = with(crossing_up(1_000.0), "condition", json!("above"));
    person
        .created(with(on_level, "metric", json!("volume_24h")))
        .await;
    let owner = owner_of(&app, "ada@example.com").await;
    let template = app.alerts.alerts(owner).await.unwrap().remove(0);
    assert_eq!(template.side, None);
    let delisted = InstrumentId::parse("ETH-PERP").unwrap();
    for index in 0..2 * job::MAX_DUE {
        let mut copy = template.clone();
        copy.id = dexera_api::store::AlertId::new();
        // Half on a market with no value at all, half sitting on their level.
        if index % 2 == 0 {
            copy.definition.instrument = delisted.clone();
        }
        assert!(app.alerts.insert_alert(&copy, u32::MAX).await.unwrap());
    }
    app.clock.advance(at(60));
    Person::new(&app, "bob@example.com")
        .await
        .created(crossing_up(105.0))
        .await;
    market.set(at(60 + 30), 106.0);
    let report = app.minute().await;
    assert_eq!(report.triggered, 1);
    // The ones on a market with no value are not read at all.
    assert!(report.due <= job::MAX_DUE as usize);
    assert_eq!(app.notifications.count(), 1);
}
