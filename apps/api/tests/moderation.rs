//! Roles, the permission matrix, leaving, moderation, the log (ADR 0017).

mod support;

use std::time::Duration;

use axum::{body::Body, http::Request};
use dexera_api::{
    auth::credentials::Username,
    clock::Clock,
    limits::Action,
    moderation::{
        AUDIT_RETENTION, AuditAction, PlatformRole, RoomAction, ShutOut,
        standing::{self, Facts, Rank, Standing},
        store::{Effect, ModerationStore, NewAudit, Order},
    },
    store::{AccountId, RoomId},
};
use serde_json::{Value, json};
use support::{LiveStream, START, TestApp};

const ROOMS: &str = "/v1/chat/rooms";

struct Person<'a> {
    app: &'a TestApp,
    name: String,
    token: String,
    id: AccountId,
}

impl<'a> Person<'a> {
    async fn new(app: &'a TestApp, name: &str) -> Self {
        let token = app.sign_up(&format!("{name}@example.com")).await;
        let name = Username::parse(&format!("{name:_<3}")).unwrap();
        Self {
            app,
            id: app.store.account_named(&name.key()).unwrap().id,
            name: name.as_str().to_owned(),
            token,
        }
    }

    async fn staff(app: &'a TestApp, name: &str, role: PlatformRole) -> Self {
        let person = Self::new(app, name).await;
        app.store.set_role(person.id, role);
        person
    }

    async fn send(&self, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
        self.app
            .authorized_json(method, path, &self.token, body)
            .await
    }

    async fn get(&self, path: &str) -> (u16, Value) {
        self.send("GET", path, None).await
    }

    async fn create(&self, name: &str, password: Option<&str>) -> String {
        let mut body = json!({ "name": name });
        if let Some(password) = password {
            body["password"] = json!(password);
        }
        let (status, room) = self.send("POST", ROOMS, Some(body)).await;
        assert_eq!(status, 201, "{room}");
        room["id"].as_str().unwrap().to_owned()
    }

    async fn join(&self, name: &str, password: &str) -> u16 {
        let body = json!({ "name": name, "password": password });
        self.send("POST", "/v1/chat/memberships", Some(body))
            .await
            .0
    }

    async fn say(&self, room: &str, body: &str) -> (u16, Value) {
        let path = format!("{ROOMS}/{room}/messages");
        self.send("POST", &path, Some(json!({ "body": body })))
            .await
    }

    async fn act(&self, room: &str, to: &Person<'_>, action: &str) -> (u16, Value) {
        let mut body = json!({ "action": action });
        if action == "time_out" {
            body["minutes"] = json!(10);
        }
        let path = format!("{ROOMS}/{room}/people/{}/actions", to.id);
        self.send("POST", &path, Some(body)).await
    }

    async fn unsay(&self, room: &str, message: &Value) -> (u16, Value) {
        let path = format!("{ROOMS}/{room}/messages/{}/removal", message["id"]);
        self.send("POST", &path, Some(json!({ "reason": "spam" })))
            .await
    }

    async fn reads(&self, room: &str) -> u16 {
        self.get(&format!("{ROOMS}/{room}/messages")).await.0
    }

    async fn rooms(&self) -> Vec<Value> {
        self.get(ROOMS).await.1["rooms"].as_array().unwrap().clone()
    }

    async fn platform(&self, to: &Person<'_>, body: Value) -> (u16, Value) {
        let path = format!("/v1/moderation/people/{}/actions", to.id);
        self.send("POST", &path, Some(body)).await
    }

    async fn stream(&self, room: &str, after: i64) -> LiveStream {
        let response = self
            .app
            .send(
                Request::get(format!("{ROOMS}/{room}/stream?after={after}"))
                    .header("authorization", format!("Bearer {}", self.token))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await;
        assert_eq!(response.status(), 200);
        LiveStream::new(response)
    }

    async fn mentions(&self) -> usize {
        let (_, page) = self.get("/v1/notifications").await;
        page["notifications"].as_array().unwrap().len()
    }
}

fn code(answer: &(u16, Value)) -> &str {
    answer.1["error"]["code"].as_str().unwrap_or_default()
}

/// Everyone someone can be in a room, with the rank of each.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Who {
    Outsider,
    Member,
    Moderator,
    Owner,
    StaffModerator,
    Admin,
}

const EVERYONE: [Who; 6] = [
    Who::Outsider,
    Who::Member,
    Who::Moderator,
    Who::Owner,
    Who::StaffModerator,
    Who::Admin,
];

/// Someone in a room. Platform staff are ordinary members of a private one.
fn someone(who: Who, private: bool) -> Facts {
    Facts {
        staff: match who {
            Who::StaffModerator => Some("moderator".into()),
            Who::Admin => Some("admin".into()),
            _ => None,
        },
        private: Some(u8::from(private)),
        owner: Some(u8::from(who == Who::Owner)),
        member: u8::from(private && who != Who::Outsider && who != Who::Owner),
        moderator: Some(u8::from(who == Who::Moderator)),
        ..Facts::default()
    }
}

/// The matrix of ADR 0017, written out again rather than computed as the code does it: who each
/// may act on in a public room and in a private one.
fn may_moderate(actor: Who, target: Who, private: bool) -> bool {
    use Who::*;
    match (actor, private) {
        (Moderator, false) => matches!(target, Outsider | Member),
        (Moderator, true) => target == Member,
        (Owner, false) => matches!(target, Outsider | Member | Moderator),
        (Owner, true) => matches!(target, Member | Moderator),
        (StaffModerator, false) => matches!(target, Outsider | Member | Moderator | Owner),
        (Admin, false) => target != Admin,
        _ => false,
    }
}

#[test]
fn the_permission_matrix_holds_for_every_role_action_and_target() {
    for private in [false, true] {
        for actor in EVERYONE {
            for target in EVERYONE {
                for same in [false, true] {
                    for action in RoomAction::ALL.iter().copied() {
                        let mut facts = someone(target, private);
                        // What an action lifts is there to lift.
                        match action {
                            RoomAction::EndTimeOut => {
                                facts.timed_out_until = Some(START.unix_ms() + 1);
                                facts.timed_out_rank = Some(0);
                            }
                            RoomAction::Readmit if target != Who::Owner => {
                                facts.shut_out = Some("removed".into());
                                facts.shut_out_rank = Some(0);
                                facts.member = 0;
                            }
                            RoomAction::UnmakeModerator => facts.moderator = Some(1),
                            _ => {}
                        }
                        let outside = private && actor == Who::Outsider;
                        let target_is_mod = facts.moderator == Some(1);
                        let decided = standing::may(
                            action,
                            &Standing::of(&someone(actor, private)).unwrap(),
                            &Standing::of(&facts).unwrap(),
                            same,
                            START,
                        );
                        let reachable =
                            !(private && target == Who::Outsider) || facts.shut_out.is_some();
                        let higher = may_moderate(actor, target, private)
                            || (action == RoomAction::Readmit
                                && private
                                && target == Who::Outsider
                                && matches!(actor, Who::Moderator | Who::Owner));
                        let expected = !outside
                            && !same
                            && reachable
                            && match action {
                                RoomAction::DeleteMessage
                                | RoomAction::TimeOut
                                | RoomAction::EndTimeOut => higher,
                                RoomAction::Remove | RoomAction::Ban => {
                                    higher && target != Who::Owner
                                }
                                RoomAction::Readmit => higher && target != Who::Owner,
                                RoomAction::MakeModerator => {
                                    actor == Who::Owner && higher && target != Who::Moderator
                                }
                                RoomAction::UnmakeModerator => {
                                    // An outsider of a private room has no role to lose.
                                    higher && target_is_mod && actor != Who::Moderator
                                }
                                RoomAction::Transfer => actor == Who::Owner,
                            };
                        assert_eq!(
                            decided.is_ok(),
                            expected,
                            "{actor:?} {action:?} {target:?} private={private} same={same}: {decided:?}"
                        );
                        if outside {
                            assert_eq!(decided, Err(standing::Refusal::UnknownRoom));
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn whoever_is_timed_out_suspended_or_shut_out_has_no_power() {
    let target = Standing::of(&someone(Who::Member, false)).unwrap();
    let later = Some(START.unix_ms() + 1);
    for who in EVERYONE {
        for change in 0..3 {
            let mut facts = someone(who, false);
            match change {
                0 => facts.timed_out_until = later,
                1 => facts.suspended_until = later,
                _ => facts.shut_out = Some("banned".into()),
            }
            let actor = Standing::of(&facts).unwrap();
            assert_eq!(actor.power(START), Rank::Member);
            for action in RoomAction::ALL.iter().copied() {
                assert!(standing::may(action, &actor, &target, false, START).is_err());
            }
            assert!(actor.bar(START).is_some());
        }
    }
}

#[test]
fn nobody_lifts_what_someone_higher_decided() {
    let in_room = |who| Standing::of(&someone(who, false)).unwrap();
    for by in [
        Rank::Moderator,
        Rank::Owner,
        Rank::StaffModerator,
        Rank::Admin,
    ] {
        for (actor, power) in [
            (Who::Moderator, Rank::Moderator),
            (Who::Owner, Rank::Owner),
            (Who::StaffModerator, Rank::StaffModerator),
            (Who::Admin, Rank::Admin),
        ] {
            let mut facts = someone(Who::Member, false);
            facts.timed_out_until = Some(START.unix_ms() + 1);
            facts.timed_out_rank = Some(by as u8);
            let timed_out = Standing::of(&facts).unwrap();
            for action in [RoomAction::TimeOut, RoomAction::EndTimeOut] {
                assert_eq!(
                    standing::may(action, &in_room(actor), &timed_out, false, START).is_ok(),
                    power >= by,
                    "{actor:?} {action:?} by {by:?}"
                );
            }
            for kind in [ShutOut::Removed, ShutOut::Banned] {
                let mut facts = someone(Who::Member, false);
                facts.shut_out = Some(kind.as_str().into());
                facts.shut_out_rank = Some(by as u8);
                let out = Standing::of(&facts).unwrap();
                assert_eq!(
                    standing::may(RoomAction::Readmit, &in_room(actor), &out, false, START).is_ok(),
                    power >= by && (kind == ShutOut::Removed || power >= Rank::Owner),
                    "{actor:?} lifts {kind:?} by {by:?}"
                );
            }
        }
    }
}

#[test]
fn platform_decisions_follow_the_matrix() {
    for actor in EVERYONE {
        for target in EVERYONE {
            for same in [false, true] {
                let (a, t) = (someone(actor, false), someone(target, false));
                let (a, t) = (Standing::of(&a).unwrap(), Standing::of(&t).unwrap());
                let staff = |who| matches!(who, Who::StaffModerator | Who::Admin);
                let higher = match actor {
                    Who::StaffModerator => !staff(target),
                    Who::Admin => target != Who::Admin,
                    _ => false,
                };
                assert_eq!(
                    standing::may_suspend(true, &a, &t, same, START).is_ok(),
                    higher && !same,
                    "{actor:?} suspends {target:?}"
                );
                for role in PlatformRole::ALL.iter().copied() {
                    assert_eq!(
                        standing::may_set_role(role, &a, &t, same, START).is_ok(),
                        actor == Who::Admin && (target != Who::Admin || same) && t.role != role,
                        "{actor:?} makes {target:?} {role:?}"
                    );
                }
            }
        }
    }
}

#[tokio::test]
async fn moderating_a_public_room_through_the_routes() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let helper = Person::new(&app, "helper").await;
    let mara = Person::new(&app, "mara").await;
    let staff = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let room = owner.create("Hall", None).await;

    // Nobody but the owner appoints; a member has no power.
    assert_eq!(mara.act(&room, &helper, "make_moderator").await.0, 403);
    assert_eq!(staff.act(&room, &helper, "make_moderator").await.0, 403);
    assert_eq!(mara.act(&room, &helper, "ban").await.0, 403);
    let (status, person) = owner.act(&room, &helper, "make_moderator").await;
    assert_eq!(status, 200, "{person}");
    assert_eq!(person["role"], "moderator");
    assert_eq!(
        code(&owner.act(&room, &helper, "make_moderator").await),
        "already_so"
    );

    // Deleting someone's message, with its record. Their own route refuses as before.
    let (_, message) = mara.say(&room, "buy my coin").await;
    assert_eq!(staff.unsay(&room, &message).await.0, 204);
    assert_eq!(
        code(&helper.unsay(&room, &message).await),
        "unknown_message"
    );
    let (_, message) = owner.say(&room, "welcome").await;
    assert_eq!(helper.unsay(&room, &message).await.0, 403);
    assert_eq!(mara.unsay(&room, &message).await.0, 403);

    // A timeout stops posting, editing, reacting and typing, and lapses by itself.
    let (_, message) = mara.say(&room, "hello").await;
    assert_eq!(helper.act(&room, &mara, "time_out").await.0, 200);
    let path = format!("{ROOMS}/{room}/messages/{}", message["id"]);
    assert_eq!(code(&mara.say(&room, "again").await), "timed_out");
    for (method, path, body) in [
        ("PATCH", path.clone(), Some(json!({ "body": "edited" }))),
        ("PUT", format!("{path}/reactions/like"), None),
        ("DELETE", format!("{path}/reactions/like"), None),
    ] {
        assert_eq!(code(&mara.send(method, &path, body).await), "timed_out");
    }
    let typing = format!("{ROOMS}/{room}/typing");
    assert_eq!(mara.send("PUT", &typing, None).await.0, 204);
    let mut stream = owner.stream(&room, 0).await;
    while let Some(event) = stream.next().await {
        assert_ne!(event["type"], "typing");
        if event["type"] == "heartbeat" {
            break;
        }
    }
    // Reading and deleting one's own still work.
    assert_eq!(mara.reads(&room).await, 200);
    assert_eq!(mara.send("DELETE", &path, None).await.0, 204);
    app.clock.advance(Duration::from_secs(600));
    assert_eq!(mara.say(&room, "back").await.0, 201);

    // A ban, by the moderator, only the owner lifts.
    assert_eq!(helper.act(&room, &mara, "ban").await.0, 200);
    assert_eq!(mara.reads(&room).await, 404);
    assert_eq!(mara.say(&room, "in?").await.0, 404);
    assert!(mara.rooms().await.is_empty());
    assert_eq!(mara.join("Hall", "whatever").await, 403);
    let returning = format!("{ROOMS}/{room}/membership");
    assert_eq!(mara.send("PUT", &returning, None).await.0, 404);
    assert_eq!(helper.act(&room, &mara, "readmit").await.0, 403);
    assert_eq!(owner.act(&room, &mara, "readmit").await.0, 200);
    assert_eq!(mara.reads(&room).await, 200);

    // Nobody reaches up, and the owner cannot be put out of their own room.
    assert_eq!(owner.act(&room, &staff, "time_out").await.0, 403);
    assert_eq!(helper.act(&room, &owner, "time_out").await.0, 403);
    assert_eq!(staff.act(&room, &owner, "ban").await.0, 403);
    assert_eq!(staff.act(&room, &owner, "time_out").await.0, 200);
    assert_eq!(owner.act(&room, &owner, "end_time_out").await.0, 403);
    assert_eq!(owner.act(&room, &mara, "remove").await.0, 403);

    // The log says who, what, whom and why; staff are not named to the room.
    let (status, log) = helper.get(&format!("{ROOMS}/{room}/audit")).await;
    assert_eq!(status, 200);
    let entries = log["entries"].as_array().unwrap();
    assert_eq!(entries[0]["action"], "time_out");
    assert_eq!(entries[0]["authority"], "staff_moderator");
    assert_eq!(entries[0]["target"], owner.name);
    assert!(entries[0].get("actor").is_none());
    assert_eq!(entries[1]["action"], "readmit");
    assert_eq!(entries[1]["actor"], owner.name);
    assert_eq!(entries.last().unwrap()["action"], "make_moderator");
    assert!(entries.iter().any(|entry| entry["reason"] == "spam"));
    assert!(!log.to_string().contains("buy my coin"));
    assert_eq!(mara.get(&format!("{ROOMS}/{room}/audit")).await.0, 403);
    let (_, log) = staff.get("/v1/moderation/audit").await;
    assert_eq!(log["entries"][0]["actor"], staff.name);
}

#[tokio::test]
async fn staff_have_no_way_into_a_private_room() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let admin = Person::staff(&app, "admin_a", PlatformRole::Admin).await;
    let room = owner.create("Night desk", Some("correct horse")).await;
    assert_eq!(mara.join("Night desk", "correct horse").await, 200);
    let (_, message) = mara.say(&room, "only us").await;

    assert_eq!(admin.reads(&room).await, 404);
    assert!(admin.rooms().await.is_empty());
    assert_eq!(admin.unsay(&room, &message).await.0, 404);
    for action in RoomAction::ALL {
        let answer = admin.act(&room, &mara, action.as_str()).await;
        assert!(matches!(answer.0, 400 | 404), "{action:?} {answer:?}");
    }
    for path in ["people", "audit", &format!("people/{}", mara.id)] {
        assert_eq!(admin.get(&format!("{ROOMS}/{room}/{path}")).await.0, 404);
    }
    assert_eq!(
        admin
            .send("DELETE", &format!("{ROOMS}/{room}"), None)
            .await
            .0,
        404
    );
    // What is done inside is not in the platform's log.
    assert_eq!(owner.act(&room, &mara, "time_out").await.0, 200);
    let (_, log) = admin.get("/v1/moderation/audit").await;
    assert_eq!(log["entries"], json!([]));
    // Invited, they are a member like any other, whom the owner still cannot act on.
    assert_eq!(admin.join("Night desk", "correct horse").await, 200);
    assert_eq!(admin.act(&room, &mara, "ban").await.0, 403);
    assert_eq!(admin.unsay(&room, &message).await.0, 403);
    assert_eq!(owner.act(&room, &admin, "ban").await.0, 403);
    // People outside are nobody there.
    let carol = Person::new(&app, "carol").await;
    assert_eq!(
        code(&owner.act(&room, &carol, "ban").await),
        "unknown_person"
    );
    assert_eq!(carol.act(&room, &mara, "ban").await.0, 404);
}

#[tokio::test]
async fn someone_removed_loses_the_room_at_once_everywhere() {
    for action in ["remove", "ban"] {
        let app = TestApp::new();
        let owner = Person::new(&app, "owner").await;
        let mara = Person::new(&app, "mara").await;
        let room = owner.create("Night desk", Some("correct horse")).await;
        assert_eq!(mara.join("Night desk", "correct horse").await, 200);
        let (_, said) = owner.say(&room, "hello @mara and all").await;
        assert_eq!(mara.mentions().await, 1);
        let mut stream = mara.stream(&room, said["revision"].as_i64().unwrap()).await;
        assert_eq!(stream.next().await.unwrap()["type"], "heartbeat");
        let before = app.clock.now();
        assert_eq!(owner.act(&room, &mara, action).await.0, 200);
        assert_eq!(owner.say(&room, "they are gone").await.0, 201);
        // The open stream ends at its next read, well before its next check, and says nothing more.
        assert_eq!(stream.next().await, None, "{action}");
        assert!(before.until(app.clock.now()) <= Duration::from_secs(2));
        assert_eq!(mara.reads(&room).await, 404);
        assert!(mara.rooms().await.is_empty());
        assert_eq!(mara.mentions().await, 0);
        assert_eq!(owner.say(&room, "ping @mara").await.0, 201);
        assert_eq!(mara.mentions().await, 0);
        // The password no longer helps, and the refusal is the one for a wrong password.
        assert_eq!(mara.join("Night desk", "correct horse").await, 403);
        // Let back in, they are a member again without it.
        assert_eq!(owner.act(&room, &mara, "readmit").await.0, 200);
        assert_eq!(mara.reads(&room).await, 200);
    }
}

#[tokio::test]
async fn an_open_stream_learns_of_a_timeout_and_shows_nobody_else() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let room = owner.create("Hall", None).await;
    let mut hers = mara.stream(&room, 0).await;
    let mut his = owner.stream(&room, 0).await;
    hers.next().await;
    his.next().await;
    assert_eq!(owner.act(&room, &mara, "time_out").await.0, 200);
    let event = hers.next().await.unwrap();
    assert_eq!(event["type"], "standing");
    assert!(event["room"]["timed_out_until_ms"].as_i64().is_some());
    assert_eq!(his.next().await.unwrap()["type"], "heartbeat");
    // The marker is no message, and counts toward no limit on posting.
    assert_eq!(
        mara.get(&format!("{ROOMS}/{room}/messages")).await.1["messages"],
        json!([])
    );
}

#[tokio::test]
async fn a_change_between_the_decision_and_the_write_refuses_the_action() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let helper = Person::new(&app, "helper").await;
    let mara = Person::new(&app, "mara").await;
    let room = owner.create("Hall", None).await;
    let id = RoomId::parse(&room).unwrap();
    assert_eq!(owner.act(&room, &helper, "make_moderator").await.0, 200);

    let order = async |target: &Person<'_>, action, effect| {
        let (a, t) = app
            .chat
            .standings(owner.id, target.id, Some(id))
            .await
            .unwrap();
        Order {
            audit: NewAudit {
                action,
                authority: Rank::Owner,
                actor: owner.id,
                target: target.id,
                room: Some(id),
                message: None,
                report: None,
                reason: None,
                until: None,
                detail: None,
                at: START,
            },
            facts_room: Some(id),
            actor: a.unwrap().seen().to_owned(),
            target: t.unwrap().seen().to_owned(),
            effect,
        }
    };
    // The moderator loses the role after being read as one: the ban does not land.
    let unmake = order(
        &helper,
        AuditAction::UnmakeModerator,
        Effect::Moderator(false),
    )
    .await;
    app.chat.race(unmake);
    assert_eq!(helper.act(&room, &mara, "ban").await.0, 403);
    assert_eq!(mara.reads(&room).await, 200);
    assert_eq!(
        app.chat.last_order().unwrap().audit.action,
        AuditAction::UnmakeModerator
    );

    // The target becomes a moderator meanwhile: their equal can no longer act on them.
    assert_eq!(owner.act(&room, &helper, "make_moderator").await.0, 200);
    let make = order(&mara, AuditAction::MakeModerator, Effect::Moderator(true)).await;
    app.chat.race(make);
    assert_eq!(helper.act(&room, &mara, "ban").await.0, 403);

    // The room is handed over meanwhile: its old owner decides nothing more.
    let give = order(
        &mara,
        AuditAction::Transfer,
        Effect::Transfer { max_owned: 20 },
    )
    .await;
    app.chat.race(give);
    let deleted = owner.send("DELETE", &format!("{ROOMS}/{room}"), None).await;
    assert_ne!(deleted.0, 204);
    assert_eq!(owner.reads(&room).await, 200);
    assert_eq!(owner.act(&room, &mara, "ban").await.0, 403);
}

#[tokio::test]
async fn owners_leave_by_handing_over_or_deleting() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let carol = Person::new(&app, "carol").await;
    let room = owner.create("Night desk", Some("correct horse")).await;
    let leaving = format!("{ROOMS}/{room}/membership");
    assert_eq!(
        code(&owner.send("DELETE", &leaving, None).await),
        "owner_cannot_leave"
    );
    assert_eq!(
        code(&carol.send("DELETE", &leaving, None).await),
        "unknown_room"
    );
    // Only to someone in the room.
    assert_eq!(
        code(&owner.act(&room, &carol, "transfer").await),
        "unknown_person"
    );
    assert_eq!(mara.join("Night desk", "correct horse").await, 200);
    assert_eq!(mara.act(&room, &owner, "transfer").await.0, 403);
    let (status, person) = owner.act(&room, &mara, "transfer").await;
    assert_eq!(status, 200, "{person}");
    assert_eq!(person["role"], "owner");
    // The old owner stays as a member, with the history, and may now leave.
    assert_eq!(owner.reads(&room).await, 200);
    assert_eq!(owner.act(&room, &mara, "ban").await.0, 403);
    assert_eq!(owner.send("DELETE", &leaving, None).await.0, 204);
    assert_eq!(owner.reads(&room).await, 404);
    assert!(owner.rooms().await.is_empty());
    assert_eq!(owner.join("Night desk", "correct horse").await, 200);
    assert_eq!(
        mara.send("DELETE", &format!("{ROOMS}/{room}"), None)
            .await
            .0,
        204
    );
    assert_eq!(owner.reads(&room).await, 404);
}

#[tokio::test]
async fn leaving_a_public_room_puts_it_away_and_drops_the_role() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let room = owner.create("Hall", None).await;
    let membership = format!("{ROOMS}/{room}/membership");
    assert_eq!(owner.act(&room, &mara, "make_moderator").await.0, 200);
    assert_eq!(mara.rooms().await[0]["moderates"], true);
    assert_eq!(owner.act(&room, &mara, "time_out").await.0, 200);
    assert_eq!(mara.send("DELETE", &membership, None).await.0, 204);
    let listed = &mara.rooms().await[0];
    assert_eq!(listed["left"], true);
    assert_eq!(listed["moderates"], false);
    assert_eq!(owner.say(&room, "hi @mara").await.0, 201);
    assert_eq!(mara.mentions().await, 0);
    let (status, back) = mara.send("PUT", &membership, None).await;
    assert_eq!(status, 200);
    assert_eq!(back["left"], false);
    assert_eq!(back["moderates"], false);
    // Going and coming back escapes nothing.
    assert_eq!(code(&mara.say(&room, "hi").await), "timed_out");
    assert_eq!(owner.say(&room, "hello @mara").await.0, 201);
    assert_eq!(mara.mentions().await, 1);
}

#[tokio::test]
async fn suspension_and_roles_are_the_platforms() {
    let app = TestApp::new();
    let admin = Person::staff(&app, "admin_a", PlatformRole::Admin).await;
    let helper = Person::staff(&app, "helper", PlatformRole::Moderator).await;
    let mara = Person::new(&app, "mara").await;
    let owner = Person::new(&app, "owner").await;
    let room = owner.create("Hall", None).await;
    let private = owner.create("Den", Some("correct horse")).await;

    // To a member, none of it exists.
    for path in [
        "/v1/moderation/staff",
        "/v1/moderation/people?username=mara",
        "/v1/moderation/audit",
    ] {
        assert_eq!(code(&mara.get(path).await), "unknown_page", "{path}");
    }
    assert_eq!(
        mara.platform(&owner, json!({ "action": "suspend" }))
            .await
            .0,
        404
    );

    let (status, found) = helper.get("/v1/moderation/people?username=MARA").await;
    assert_eq!(status, 200);
    assert_eq!(found["may_suspend"], true);
    assert_eq!(found["may_become"], json!([]));
    assert!(!found.to_string().contains("example.com"));

    // Suspended: reading goes on, taking part does not, in any room.
    let (status, person) = helper
        .platform(
            &owner,
            json!({ "action": "suspend", "days": 1, "reason": "raid" }),
        )
        .await;
    assert_eq!(status, 200, "{person}");
    assert_eq!(person["suspended"], true);
    assert_eq!(code(&owner.say(&room, "hi").await), "chat_suspended");
    assert_eq!(owner.reads(&room).await, 200);
    assert_eq!(owner.act(&room, &mara, "ban").await.0, 403);
    let new = json!({ "name": "Other" });
    assert_eq!(
        code(&owner.send("POST", ROOMS, Some(new)).await),
        "chat_suspended"
    );
    assert_eq!(owner.act(&private, &mara, "transfer").await.0, 404);
    helper.platform(&mara, json!({ "action": "suspend" })).await;
    assert_eq!(mara.join("Den", "correct horse").await, 403);
    let ended = helper
        .platform(&mara, json!({ "action": "end_suspension" }))
        .await;
    assert_eq!(ended.0, 200);
    app.clock.advance(Duration::from_secs(24 * 60 * 60));
    assert_eq!(owner.say(&room, "hi").await.0, 201);

    // Roles: admins only, never on an equal, and never the last admin's own.
    let role = |role: &str| json!({ "action": "set_role", "role": role });
    assert_eq!(helper.platform(&mara, role("moderator")).await.0, 403);
    assert_eq!(
        code(&admin.platform(&admin, role("member")).await),
        "last_admin"
    );
    let (status, person) = admin.platform(&mara, role("admin")).await;
    assert_eq!(status, 200);
    assert_eq!(person["role"], "admin");
    assert_eq!(admin.platform(&mara, role("member")).await.0, 403);
    assert_eq!(admin.platform(&helper, role("member")).await.0, 200);
    assert_eq!(helper.get("/v1/moderation/staff").await.0, 404);
    assert_eq!(admin.platform(&admin, role("member")).await.0, 200);
    assert_eq!(
        code(&mara.platform(&mara, role("member")).await),
        "last_admin"
    );

    // Only admins see roles given.
    let (_, log) = mara.get("/v1/moderation/audit").await;
    assert_eq!(log["entries"][0]["action"], "set_role");
    assert_eq!(log["entries"][0]["role"], "member");
    let other = Person::staff(&app, "other", PlatformRole::Moderator).await;
    let (_, log) = other.get("/v1/moderation/audit").await;
    assert!(!log.to_string().contains("set_role"), "{log}");
    assert!(log.to_string().contains("raid"));
    let (_, account) = other.get("/v1/auth/session").await;
    assert_eq!(account["account"]["role"], "moderator");
}

#[tokio::test]
async fn staff_delete_public_rooms_and_it_is_recorded() {
    let app = TestApp::new();
    let staff = Person::staff(&app, "warden", PlatformRole::Moderator).await;
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let room = owner.create("Hall", None).await;
    let path = format!("{ROOMS}/{room}");
    owner.act(&room, &mara, "make_moderator").await;
    assert_eq!(
        code(&mara.send("DELETE", &path, None).await),
        "room_not_owned"
    );
    assert_eq!(staff.send("DELETE", &path, None).await.0, 204);
    assert_eq!(owner.reads(&room).await, 404);
    let (_, log) = staff.get("/v1/moderation/audit").await;
    assert_eq!(log["entries"][0]["action"], "delete_room");
    assert_eq!(log["entries"][0]["room"], "Hall");
    assert_eq!(log["entries"][0]["authority"], "staff_moderator");
}

#[tokio::test]
async fn people_lists_show_what_the_viewer_may_know_and_do() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let carol = Person::new(&app, "carol").await;
    let room = owner.create("Hall", None).await;
    owner.act(&room, &mara, "ban").await;
    owner.act(&room, &carol, "time_out").await;
    let list = async |person: &Person<'_>| {
        let (status, body) = person.get(&format!("{ROOMS}/{room}/people")).await;
        assert_eq!(status, 200);
        body["people"].as_array().unwrap().clone()
    };
    let seen = list(&owner).await;
    assert_eq!(seen.len(), 3);
    assert_eq!(seen[0]["role"], "owner");
    assert_eq!(seen[0]["actions"], json!([]));
    assert_eq!(seen[2]["shut_out"], "banned");
    assert_eq!(seen[2]["actions"], json!(["delete_message", "readmit"]));
    let seen = list(&carol).await;
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0]["actions"], json!([]));
    let path = format!("{ROOMS}/{room}/people/{}", mara.id);
    assert_eq!(carol.get(&path).await.0, 404);
    assert_eq!(mara.get(&path).await.0, 404);
}

#[tokio::test]
async fn malformed_actions_outages_floods_and_retention() {
    let app = TestApp::new();
    let owner = Person::new(&app, "owner").await;
    let mara = Person::new(&app, "mara").await;
    let room = owner.create("Hall", None).await;
    let path = format!("{ROOMS}/{room}/people/{}/actions", mara.id);
    for body in [
        json!({}),
        json!({ "action": "promote" }),
        json!({ "action": "time_out" }),
        json!({ "action": "time_out", "minutes": 0 }),
        json!({ "action": "time_out", "minutes": 40_321 }),
        json!({ "action": "ban", "minutes": 5 }),
        json!({ "action": "delete_message" }),
        json!({ "action": "ban", "reason": "x".repeat(201) }),
        json!({ "action": "ban", "role": "admin" }),
        json!({ "action": "ban", "actor": owner.id }),
    ] {
        assert_eq!(
            owner.send("POST", &path, Some(body.clone())).await.0,
            400,
            "{body}"
        );
    }
    for id in ["not-a-person", &AccountId::new().to_string()] {
        let path = format!("{ROOMS}/{room}/people/{id}/actions");
        let body = Some(json!({ "action": "ban" }));
        assert_eq!(
            code(&owner.send("POST", &path, body).await),
            "unknown_person"
        );
    }
    app.chat.set_unavailable(true);
    assert_eq!(owner.act(&room, &mara, "ban").await.0, 503);
    app.chat.set_unavailable(false);
    // Banning and letting back in, over and over, meets a limit.
    let mut refused = None;
    for turn in 0..Action::Moderate.rule().quotas[0].max + 1 {
        let action = if turn % 2 == 0 { "ban" } else { "readmit" };
        let answer = owner.act(&room, &mara, action).await;
        if answer.0 == 429 {
            refused = Some(answer);
            break;
        }
    }
    assert_eq!(code(&refused.expect("a limit")), "rate_limited");
    let mut refused = false;
    for _ in 0..=Action::Membership.rule().quotas[0].max {
        let membership = format!("{ROOMS}/{room}/membership");
        refused |= mara.send("PUT", &membership, None).await.0 == 429;
    }
    assert!(refused);
    ModerationStore::delete_stale(&*app.chat, START - Duration::from_secs(1), START)
        .await
        .unwrap();
    assert!(app.chat.last_order().is_some());
    let later = app.clock.now() + AUDIT_RETENTION;
    ModerationStore::delete_stale(
        &*app.chat,
        later - AUDIT_RETENTION + Duration::from_secs(1),
        later,
    )
    .await
    .unwrap();
    assert!(app.chat.last_order().is_none());
}
