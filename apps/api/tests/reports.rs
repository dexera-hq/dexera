//! Reporting, the staff's queue, what a room sees of it, and blocking (ADR 0017).

mod support;

use std::time::Duration;

use dexera_api::{
    clock::Clock,
    limits::{Action, Exact},
    moderation::{
        AuditAction, PlatformRole,
        blocks::{BlockStore, Blocked},
        reports::{
            self, Handling, MAX_REPORT_AGE, REPORT_CONTEXT, REPORT_RETENTION, ReportNote,
            ReportStatus, ReportStore,
        },
        standing::Rank,
        store::ModerationStore,
    },
    store::{AccountId, ReportId},
};
use serde_json::{Value, json};
use support::{
    TestApp,
    person::{Person, ROOMS, code},
};

const QUEUE: &str = "/v1/moderation/reports";
const BLOCKS: &str = "/v1/chat/blocks";

async fn report_message(by: &Person<'_>, room: &str, message: &Value) -> (u16, Value) {
    let body = json!({
        "subject": { "kind": "message", "message": message["id"] }, "room": room, "reason": "spam",
        "note": "again and again",
    });
    by.send("POST", "/v1/chat/reports", Some(body)).await
}

async fn report(by: &Person<'_>, body: Value) -> (u16, Value) {
    by.send("POST", "/v1/chat/reports", Some(body)).await
}

async fn queue(staff: &Person<'_>) -> Vec<Value> {
    let (status, page) = staff.get(QUEUE).await;
    assert_eq!(status, 200, "{page}");
    page["reports"].as_array().unwrap().clone()
}

async fn closed(staff: &Person<'_>) -> Vec<Value> {
    let (_, page) = staff.get(&format!("{QUEUE}?closed=true")).await;
    page["reports"].as_array().unwrap().clone()
}

async fn handle(staff: &Person<'_>, id: &Value, action: &str) -> (u16, Value) {
    let body = json!({ "action": action, "note": "looked into it" });
    staff
        .send("POST", &format!("{QUEUE}/{id}/actions"), Some(body))
        .await
}

async fn in_room(by: &Person<'_>, room: &str) -> (u16, Value) {
    by.get(&format!("{ROOMS}/{room}/reports")).await
}

/// Whether `viewer` sees the room's newest message marked as reported.
async fn badge(viewer: &Person<'_>, room: &str) -> bool {
    let (_, page) = viewer.get(&format!("{ROOMS}/{room}/messages")).await;
    let messages = page["messages"].as_array().unwrap();
    messages.last().unwrap()["reported"].as_bool().unwrap()
}

#[tokio::test]
async fn a_report_keeps_what_it_is_about_and_joins_the_ones_before_it() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let ada = Person::new(&app, "ada").await;
    let bob = Person::new(&app, "bob").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let hall = owner.create("Hall", None).await;
    for line in ["before", "just before"] {
        ada.say(&hall, line).await;
    }
    let (_, said) = mara.say(&hall, "buy my signals").await;
    ada.say(&hall, "after").await;
    for by in [&ada, &bob, &ada] {
        assert_eq!(report_message(by, &hall, &said).await.0, 204);
    }
    // Editing or deleting it loses nothing.
    let path = format!("{ROOMS}/{hall}/messages/{}", said["id"]);
    mara.send("PATCH", &path, Some(json!({ "body": "hello everyone" })))
        .await;
    assert_eq!(mara.send("DELETE", &path, None).await.0, 204);

    let open = queue(&warden).await;
    assert_eq!(open.len(), 1);
    assert_eq!(open[0]["reports"], 2);
    assert_eq!(open[0]["body"], "buy my signals");
    assert_eq!(open[0]["message_there"], false);
    assert_eq!(open[0]["person"], "mara");
    assert_eq!(open[0]["room"], "Hall");
    assert_eq!(open[0]["reasons"], json!(["spam"]));
    let (status, detail) = warden.get(&format!("{QUEUE}/{}", open[0]["id"])).await;
    assert_eq!(status, 200);
    let names: Vec<&str> = detail["reporters"]
        .as_array()
        .unwrap()
        .iter()
        .map(|reporter| reporter["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["ada", "bob"]);
    assert_eq!(detail["reporters"][0]["note"], "again and again");
    let around: Vec<&str> = detail["context"]
        .as_array()
        .unwrap()
        .iter()
        .map(|message| message["body"].as_str().unwrap())
        .collect();
    assert_eq!(around, ["before", "just before", "after"]);
    assert_eq!(detail["may_delete"], false);
    assert_eq!(detail["may_suspend"], true);
}

#[tokio::test]
async fn context_is_bounded_on_both_sides() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let hall = owner.create("Hall", None).await;
    for index in 0..8 {
        owner.say(&hall, &format!("before {index}")).await;
    }
    let (_, said) = mara.say(&hall, "this one").await;
    for index in 0..8 {
        owner.say(&hall, &format!("after {index}")).await;
    }
    report_message(&owner, &hall, &said).await;
    let id = queue(&warden).await[0]["id"].clone();
    let (_, detail) = warden.get(&format!("{QUEUE}/{id}")).await;
    let context = detail["context"].as_array().unwrap();
    assert_eq!(context.len(), 2 * REPORT_CONTEXT as usize + 1);
    assert_eq!(context[0]["body"], "before 3");
    assert_eq!(context.last().unwrap()["body"], "after 4");
}

#[tokio::test]
async fn only_what_a_person_can_see_can_be_reported() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let ada = Person::new(&app, "ada").await;
    let den = owner.create("Den", Some("open sesame")).await;
    let hall = owner.create("Hall", None).await;
    let (_, secret) = owner.say(&den, "secret").await;
    let (_, mine) = ada.say(&hall, "mine").await;
    let unknown_room = report_message(&ada, &den, &secret).await;
    assert_eq!((unknown_room.0, code(&unknown_room)), (404, "unknown_room"));
    // Nor through another room, nor one's own.
    for (room, message) in [(&hall, &secret), (&hall, &mine)] {
        let answer = report_message(&ada, room, message).await;
        assert_eq!((answer.0, code(&answer)), (404, "unknown_message"));
    }
    let nobody = json!({ "subject": { "kind": "person", "person": AccountId::new() }, "room": hall, "reason": "scam" });
    assert_eq!(report(&ada, nobody).await.0, 404);
    for body in [
        json!({ "subject": { "kind": "person", "person": ada.id }, "room": hall, "reason": "scam" }),
        json!({ "subject": { "kind": "person" }, "room": hall, "reason": "scam" }),
        json!({ "subject": { "kind": "message" }, "room": hall, "reason": "scam" }),
        json!({ "subject": { "kind": "room", "message": mine["id"] }, "room": hall, "reason": "scam" }),
        json!({ "subject": { "kind": "room" }, "room": hall, "reason": "boring" }),
        json!({ "subject": { "kind": "room" }, "room": hall, "reason": "spam", "note": "x".repeat(ReportNote::MAX_CHARS + 1) }),
    ] {
        assert_eq!(report(&ada, body.clone()).await.0, 400, "{body}");
    }
    let own = json!({ "subject": { "kind": "room" }, "room": hall, "reason": "spam" });
    assert_eq!(report(&owner, own.clone()).await.0, 400);
    assert_eq!(report(&ada, own).await.0, 204);
}

#[tokio::test]
async fn reports_are_staffs_alone_and_never_about_themselves() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let ada = Person::new(&app, "ada").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let second = Person::staff(&app, "second", PlatformRole::Moderator).await;
    let hall = owner.create("Hall", None).await;
    let (_, said) = warden.say(&hall, "hm").await;
    report_message(&ada, &hall, &said).await;
    let id = queue(&second).await[0]["id"].clone();
    assert!(queue(&warden).await.is_empty());
    assert_eq!(warden.get(&format!("{QUEUE}/{id}")).await.0, 404);
    assert_eq!(handle(&warden, &id, "dismiss").await.0, 404);
    for person in [&owner, &ada] {
        assert_eq!(person.get(QUEUE).await.0, 404);
        assert_eq!(person.get(&format!("{QUEUE}/{id}")).await.0, 404);
        assert_eq!(handle(person, &id, "resolve").await.0, 404);
    }
    // Someone who stands as high does not delete it, or suspend them.
    assert_eq!(handle(&second, &id, "delete_message").await.0, 403);
    let (_, detail) = second.get(&format!("{QUEUE}/{id}")).await;
    assert_eq!(
        (&detail["may_delete"], &detail["may_suspend"]),
        (&json!(false), &json!(false))
    );
    // A role taken away takes the page with it.
    app.store.set_role(second.id, PlatformRole::Member);
    assert_eq!(second.get(QUEUE).await.0, 404);
    assert_eq!(handle(&second, &id, "dismiss").await.0, 404);
    for path in ["abc", "0", "99"] {
        assert_eq!(warden.get(&format!("{QUEUE}/{path}")).await.0, 404);
    }
}

#[tokio::test]
async fn a_private_room_shows_staff_the_reported_message_and_nothing_else() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let ada = Person::new(&app, "ada").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let admin = Person::staff(&app, "admin_a", PlatformRole::Admin).await;
    let den = owner.create("Den", Some("open sesame")).await;
    for person in [&mara, &ada] {
        assert_eq!(person.join("Den", "open sesame").await, 200);
    }
    ada.say(&den, "private thoughts").await;
    let (_, said) = mara.say(&den, "threats").await;
    assert_eq!(report_message(&ada, &den, &said).await.0, 204);
    // Unread, the queue shows neither the text nor the message; opening it does, on the record.
    let listed = queue(&warden).await.remove(0);
    assert_eq!(listed["private"], true);
    assert!(listed.get("body").is_none() && listed.get("message").is_none());
    let path = format!("{QUEUE}/{}", listed["id"]);
    for _ in 0..3 {
        let (_, detail) = warden.get(&path).await;
        assert_eq!(detail["report"]["body"], "threats");
        assert_eq!(detail["context"], json!([]));
        assert!(detail["report"].get("room_id").is_none());
        assert_eq!(detail["may_delete"], true);
    }
    let views = |log: Value| {
        let entries = log["entries"].as_array().unwrap().clone();
        entries
            .iter()
            .filter(|entry| entry["action"] == "view_report")
            .count()
    };
    assert_eq!(views(admin.get("/v1/moderation/audit").await.1), 1);
    assert_eq!(views(warden.get("/v1/moderation/audit").await.1), 0);
    app.clock.advance(Duration::from_secs(60 * 60 + 1));
    warden.get(&path).await;
    assert_eq!(views(admin.get("/v1/moderation/audit").await.1), 2);
    // The room itself stays closed to them.
    assert_eq!(warden.reads(&den).await, 404);
    assert_eq!(in_room(&warden, &den).await.0, 404);
    assert_eq!(warden.act(&den, &mara, "remove").await.0, 404);
    assert_eq!(warden.unsay(&den, &said).await.0, 404);
    // Through the report, the message can go.
    let (status, report) = handle(&warden, &listed["id"], "delete_message").await;
    assert_eq!((status, &report["message_there"]), (200, &json!(false)));
    let (_, page) = ada.get(&format!("{ROOMS}/{den}/messages")).await;
    assert_eq!(page["messages"].as_array().unwrap().len(), 1);
    assert_eq!(
        handle(&warden, &listed["id"], "delete_message").await.0,
        404
    );
    // Its owner learns that it went, not who reported it or which staff did it.
    let (_, log) = owner.get(&format!("{ROOMS}/{den}/audit")).await;
    assert_eq!(log["entries"][0]["action"], "delete_message");
    assert!(log["entries"][0].get("actor").is_none());
    assert_eq!(log["entries"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn closing_reopening_and_reporting_again() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let ada = Person::new(&app, "ada").await;
    let bob = Person::new(&app, "bob").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let hall = owner.create("Hall", None).await;
    let (_, said) = mara.say(&hall, "spam").await;
    report_message(&ada, &hall, &said).await;
    let id = queue(&warden).await[0]["id"].clone();
    assert_eq!(handle(&warden, &id, "reopen").await.0, 409);
    let (status, report) = handle(&warden, &id, "dismiss").await;
    assert_eq!(status, 200);
    assert_eq!(report["status"], "dismissed");
    assert_eq!(report["handled_by"], "warden");
    assert_eq!(report["note"], "looked into it");
    assert_eq!(handle(&warden, &id, "resolve").await.0, 409);
    assert!(queue(&warden).await.is_empty());
    assert_eq!(closed(&warden).await.len(), 1);
    // The same person cannot reopen it by reporting again; someone else's report is a new one.
    assert_eq!(report_message(&ada, &hall, &said).await.0, 204);
    assert!(queue(&warden).await.is_empty());
    report_message(&bob, &hall, &said).await;
    assert_eq!(queue(&warden).await.len(), 1);
    let again = handle(&warden, &id, "reopen").await;
    assert_eq!((again.0, code(&again)), (409, "already_so"));
    handle(&warden, &queue(&warden).await[0]["id"], "resolve").await;
    let (status, report) = handle(&warden, &id, "reopen").await;
    assert_eq!((status, &report["status"]), (200, &json!("open")));
    assert!(report.get("handled_by").is_none());
    // A day later the same person may report it again.
    handle(&warden, &id, "resolve").await;
    app.clock.advance(Duration::from_secs(24 * 60 * 60 + 1));
    report_message(&ada, &hall, &said).await;
    assert_eq!(queue(&warden).await.len(), 1);
    let (_, log) = warden.get("/v1/moderation/audit").await;
    let actions: Vec<&str> = log["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["action"].as_str().unwrap())
        .collect();
    assert_eq!(
        actions,
        [
            "close_report",
            "reopen_report",
            "close_report",
            "close_report"
        ]
    );
}

#[tokio::test]
async fn a_room_sees_reports_of_those_below_and_never_who_made_them() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mod_a = Person::new(&app, "mod_a").await;
    let mod_b = Person::new(&app, "mod_b").await;
    let mara = Person::new(&app, "mara").await;
    let ada = Person::new(&app, "ada").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let hall = owner.create("Hall", None).await;
    for person in [&mod_a, &mod_b] {
        assert_eq!(owner.act(&hall, person, "make_moderator").await.0, 200);
    }
    for person in [&owner, &mod_a, &mara, &warden] {
        let (_, said) = person.say(&hall, &format!("by {}", person.name)).await;
        assert_eq!(report_message(&ada, &hall, &said).await.0, 204);
    }
    let seen = async |viewer: &Person<'_>| {
        let (status, page) = in_room(viewer, &hall).await;
        if status != 200 {
            return Err(status);
        }
        assert!(!page.to_string().contains("\"ada"), "{page}");
        let reports = page["reports"].as_array().unwrap().clone();
        Ok(reports
            .iter()
            .map(|report| report["person"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>())
    };
    assert_eq!(seen(&mod_a).await.unwrap(), ["mara"]);
    assert_eq!(seen(&mod_b).await.unwrap(), ["mara"]);
    assert_eq!(seen(&owner).await.unwrap(), ["mara", "mod_a"]);
    assert_eq!(seen(&warden).await.unwrap(), ["mara", "mod_a", "owner"]);
    assert_eq!(seen(&mara).await, Err(403));
    assert_eq!(seen(&ada).await, Err(403));
    // Reports of people and rooms are the staff's.
    report(
        &ada,
        json!({ "subject": { "kind": "person", "person": mara.id }, "room": hall, "reason": "scam" }),
    )
    .await;
    report(
        &ada,
        json!({ "subject": { "kind": "room" }, "room": hall, "reason": "scam" }),
    )
    .await;
    assert_eq!(seen(&owner).await.unwrap(), ["mara", "mod_a"]);
    assert_eq!(queue(&warden).await.len(), 5);
    // Staff who own the room do not learn who reported either.
    let yard = warden.create("Yard", None).await;
    let (_, said) = mara.say(&yard, "hm").await;
    report_message(&ada, &yard, &said).await;
    let (_, detail) = warden
        .get(&format!("{QUEUE}/{}", queue(&warden).await[0]["id"]))
        .await;
    assert_eq!(detail["reporters"], json!([]));
}

#[tokio::test]
async fn the_badge_and_its_event_reach_those_who_moderate_and_nobody_else() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let ada = Person::new(&app, "ada").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let hall = owner.create("Hall", None).await;
    let (_, said) = mara.say(&hall, "spam").await;
    let after = said["revision"].as_i64().unwrap();
    let mut streams = Vec::new();
    for person in [&owner, &warden, &mara, &ada] {
        let mut stream = person.stream(&hall, after).await;
        assert_eq!(stream.next().await.unwrap()["type"], "heartbeat");
        streams.push(stream);
    }
    report_message(&ada, &hall, &said).await;
    let reported = json!({ "type": "reported", "id": said["id"], "reported": true });
    for (index, stream) in streams.iter_mut().enumerate() {
        let event = stream.next().await.unwrap();
        if index < 2 {
            assert_eq!(event, reported);
        } else {
            assert_eq!(event["type"], "heartbeat");
        }
    }
    for (person, shown) in [
        (&owner, true),
        (&warden, true),
        (&mara, false),
        (&ada, false),
    ] {
        assert_eq!(badge(person, &hall).await, shown, "{}", person.name);
    }
    // Closing the report takes it away.
    let id = queue(&warden).await[0]["id"].clone();
    handle(&warden, &id, "dismiss").await;
    let mut stream = owner.stream(&hall, after + 1).await;
    let event = stream.next().await.unwrap();
    assert_eq!(event["reported"], false);
    assert!(!badge(&owner, &hall).await);
    // Not about oneself, or someone who stands as high.
    let (_, said) = owner.say(&hall, "owner's own").await;
    report_message(&ada, &hall, &said).await;
    assert!(!badge(&owner, &hall).await);
    assert!(badge(&warden, &hall).await);
}

#[tokio::test]
async fn reports_are_limited_an_hour_and_expire() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let ada = Person::new(&app, "ada").await;
    let bob = Person::new(&app, "bob").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let hall = owner.create("Hall", None).await;
    let max = Exact::FileReport.quota().max;
    let mut messages = Vec::new();
    for index in 0..=max {
        messages.push(owner.say(&hall, &format!("{index}")).await.1);
    }
    for message in &messages[..max as usize] {
        assert_eq!(report_message(&ada, &hall, message).await.0, 204);
    }
    let last = &messages[max as usize];
    let refused = report_message(&ada, &hall, last).await;
    assert_eq!((refused.0, code(&refused)), (429, "rate_limited"));
    assert_eq!(
        refused.1["error"]["message"],
        Exact::FileReport.rule().message
    );
    // What they reported already stays so, and nobody else is held up.
    assert_eq!(report_message(&ada, &hall, &messages[0]).await.0, 204);
    assert_eq!(report_message(&bob, &hall, last).await.0, 204);
    app.clock.advance(Exact::FileReport.quota().per);
    assert_eq!(report_message(&ada, &hall, last).await.0, 204);

    let id = queue(&warden).await[0]["id"].clone();
    handle(&warden, &id, "resolve").await;
    app.clock.advance(REPORT_RETENTION - Duration::from_secs(1));
    reports::expire(&*app.chat, app.clock.now()).await.unwrap();
    let warden = Person::staff(&app, "warden2", PlatformRole::Moderator).await;
    assert_eq!(closed(&warden).await.len(), 1);
    app.clock.advance(Duration::from_secs(2));
    reports::expire(&*app.chat, app.clock.now()).await.unwrap();
    assert!(closed(&warden).await.is_empty());
    assert_eq!(queue(&warden).await.len(), max as usize);
    app.clock.advance(MAX_REPORT_AGE);
    reports::expire(&*app.chat, app.clock.now()).await.unwrap();
    let warden = Person::staff(&app, "warden3", PlatformRole::Moderator).await;
    assert!(queue(&warden).await.is_empty());
}

#[tokio::test]
async fn a_concurrent_role_change_stops_a_handling() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let ada = Person::new(&app, "ada").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let hall = owner.create("Hall", None).await;
    let (_, said) = owner.say(&hall, "hm").await;
    report_message(&ada, &hall, &said).await;
    let id = queue(&warden).await[0]["id"].as_i64().unwrap();
    let handling = |seen: String| Handling {
        report: ReportId::new(id).unwrap(),
        action: AuditAction::CloseReport,
        authority: Rank::StaffModerator,
        by: warden.id,
        seen,
        from: ReportStatus::Open,
        to: Some(ReportStatus::Dismissed),
        note: None,
        at: app.clock.now(),
    };
    let (seen, _) = app
        .chat
        .standings(warden.id, warden.id, None)
        .await
        .unwrap();
    let seen = seen.unwrap().seen().to_owned();
    app.store.set_role(warden.id, PlatformRole::Member);
    assert!(!app.chat.handle(&handling(seen.clone())).await.unwrap());
    app.store.set_role(warden.id, PlatformRole::Moderator);
    assert!(app.chat.handle(&handling(seen)).await.unwrap());
}

async fn block(by: &Person<'_>, who: &Person<'_>) -> (u16, Value) {
    by.send("PUT", &format!("{BLOCKS}/{}", who.id), None).await
}

async fn unblock(by: &Person<'_>, who: &Person<'_>) -> (u16, Value) {
    by.send("DELETE", &format!("{BLOCKS}/{}", who.id), None)
        .await
}

#[tokio::test]
async fn blocking_hides_messages_mentions_and_typing_from_the_blocker_alone() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada").await;
    let mara = Person::new(&app, "mara").await;
    let bob = Person::new(&app, "bob").await;
    let hall = ada.create("Hall", None).await;
    let hello = format!("hello @{}", ada.name);
    let (_, said) = mara.say(&hall, &hello).await;
    assert_eq!(ada.mentions().await, 1);
    let mut stream = ada.stream(&hall, said["revision"].as_i64().unwrap()).await;
    assert_eq!(stream.next().await.unwrap()["type"], "heartbeat");
    for _ in 0..2 {
        assert_eq!(block(&ada, &mara).await.0, 204);
    }
    // What she mentioned before is hidden with the rest.
    assert_eq!(ada.mentions().await, 0);
    let (_, page) = ada.get("/v1/notifications").await;
    assert_eq!(page["unread"]["mention"], 0);
    mara.say(&hall, &format!("{hello} again")).await;
    assert_eq!(ada.mentions().await, 0);
    let event = stream.next().await.unwrap();
    assert_eq!(event["message"]["author"]["blocked"], true);
    // Typing too, on the stream that was open.
    let typing = format!("{ROOMS}/{hall}/typing");
    mara.send("PUT", &typing, None).await;
    assert_eq!(stream.next().await.unwrap()["type"], "heartbeat");
    bob.send("PUT", &typing, None).await;
    let event = stream.next().await.unwrap();
    assert_eq!(event["people"], json!([bob.name]));
    // A reply to what she said marks the quote.
    let path = format!("{ROOMS}/{hall}/messages");
    let body = json!({ "body": "indeed", "reply_to": said["id"] });
    bob.send("POST", &path, Some(body)).await;
    let (_, page) = ada.get(&path).await;
    let last = page["messages"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["author"]["blocked"], false);
    assert_eq!(last["reply"]["author"]["blocked"], true);
    // Nobody else sees any of it.
    for person in [&mara, &bob] {
        let (_, page) = person.get(&path).await;
        assert!(!page.to_string().contains("\"blocked\":true"));
        assert_eq!(person.get(BLOCKS).await.1, json!({ "people": [] }));
    }
    let (_, list) = ada.get(BLOCKS).await;
    assert_eq!(list["people"][0]["name"], "mara");
    for _ in 0..2 {
        assert_eq!(unblock(&ada, &mara).await.0, 204);
    }
    assert_eq!(ada.mentions().await, 1);
    let (_, page) = ada.get(&path).await;
    assert!(!page.to_string().contains("\"blocked\":true"));
}

#[tokio::test]
async fn blocking_changes_nothing_about_who_may_do_what() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let hall = owner.create("Hall", None).await;
    let (_, said) = mara.say(&hall, "spam").await;
    block(&warden, &mara).await;
    block(&mara, &warden).await;
    block(&mara, &owner).await;
    report_message(&owner, &hall, &said).await;
    let id = queue(&warden).await[0]["id"].clone();
    let (_, detail) = warden.get(&format!("{QUEUE}/{id}")).await;
    assert_eq!(detail["context"][0]["author"]["blocked"], false);
    assert_eq!(warden.act(&hall, &mara, "time_out").await.0, 200);
    assert_eq!(mara.say(&hall, "more").await.0, 403);
    assert_eq!(warden.act(&hall, &mara, "end_time_out").await.0, 200);
    assert_eq!(owner.act(&hall, &mara, "ban").await.0, 200);
    assert_eq!(mara.reads(&hall).await, 404);
}

#[tokio::test]
async fn blocks_are_the_accounts_own_and_bounded() {
    let app = TestApp::new();
    let ada = Person::new(&app, "ada").await;
    let mara = Person::new(&app, "mara").await;
    assert_eq!(block(&ada, &ada).await.0, 404);
    let nobody = format!("{BLOCKS}/{}", AccountId::new());
    assert_eq!(ada.send("PUT", &nobody, None).await.0, 404);
    assert_eq!(
        ada.send("PUT", &format!("{BLOCKS}/nonsense"), None).await.0,
        404
    );
    assert_eq!(
        app.authorized_json("GET", BLOCKS, "none", None).await.0,
        401
    );
    // Someone at the limit, without making as many accounts through the routes.
    assert_eq!(
        app.chat
            .block(ada.id, mara.id, app.clock.now(), 0)
            .await
            .unwrap(),
        Blocked::Full
    );
    let burst = Action::Block.rule().quotas[0].max;
    // Both naming nobody and the failures above spent from it.
    let mut refused = 0;
    for _ in 0..burst {
        refused += u32::from(block(&ada, &mara).await.0 == 429);
        refused += u32::from(unblock(&ada, &mara).await.0 == 429);
    }
    assert!(refused >= burst, "{refused}");
    assert_eq!(block(&mara, &ada).await.0, 204);
}

#[tokio::test]
async fn storage_failures_answer_as_chat_being_unavailable() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let ada = Person::new(&app, "ada").await;
    let warden = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let hall = owner.create("Hall", None).await;
    let (_, said) = owner.say(&hall, "hm").await;
    app.chat.set_unavailable(true);
    for answer in [
        report_message(&ada, &hall, &said).await,
        block(&ada, &owner).await,
        unblock(&ada, &owner).await,
        ada.get(BLOCKS).await,
        in_room(&owner, &hall).await,
        warden.get(QUEUE).await,
    ] {
        assert_eq!((answer.0, code(&answer)), (503, "unavailable"));
    }
}
