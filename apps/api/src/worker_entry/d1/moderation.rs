//! Moderation in D1 (`moderation::sql` has the statements).

use async_trait::async_trait;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;

use super::{D1Store, avatar, number, optional_text, optional_time, stored, text, time};
use crate::{
    auth::credentials::Username,
    clock::Timestamp,
    moderation::{
        AuditAction, Authority, PlatformRole, sql,
        standing::Standing,
        store::{Acted, AuditRecord, Effect, Left, ModerationStore, Order, PersonRecord, Who},
    },
    store::{AccountId, RoomId, StoreError, StoreResult},
};

#[derive(Deserialize)]
struct FactsRow {
    actor: Option<String>,
    target: Option<String>,
}

#[derive(Deserialize)]
struct PersonRow {
    id: String,
    username: Option<String>,
    avatar_id: Option<String>,
    facts: String,
}

impl PersonRow {
    fn into_record(self) -> StoreResult<PersonRecord> {
        Ok(PersonRecord {
            id: AccountId::from_stored(&self.id)?,
            name: self.username.map(Username::from_stored),
            avatar: avatar(self.avatar_id)?,
            standing: Standing::read(self.facts)?,
        })
    }
}

#[derive(Deserialize)]
struct AuditRow {
    seq: i64,
    action: String,
    authority: String,
    actor_name: Option<String>,
    target_name: Option<String>,
    room_name: Option<String>,
    reason: Option<String>,
    until_at: Option<i64>,
    detail: Option<String>,
    created_at: i64,
}

impl AuditRow {
    fn into_record(self) -> StoreResult<AuditRecord> {
        Ok(AuditRecord {
            seq: self.seq,
            action: stored(&self.action, AuditAction::parse)?,
            authority: stored(&self.authority, Authority::parse)?,
            actor: self.actor_name,
            target: self.target_name,
            room: self.room_name,
            reason: self.reason,
            until: self.until_at.map(Timestamp::from_unix_ms),
            detail: self.detail,
            at: Timestamp::from_unix_ms(self.created_at),
        })
    }
}

#[derive(Deserialize)]
struct CountRow {
    count: u32,
}

#[derive(Deserialize)]
struct OwnerRow {
    owner_id: String,
}

fn id(value: impl ToString) -> JsValue {
    text(&value.to_string())
}

impl D1Store {
    async fn count(&self, sql: &'static str, values: Vec<JsValue>) -> StoreResult<u32> {
        let row: Option<CountRow> = self.first("moderation_count", sql, values).await?;
        Ok(row.map_or(0, |row| row.count))
    }

    /// Why a claim stored nothing.
    async fn refused(&self, order: &Order) -> StoreResult<Acted> {
        let audit = &order.audit;
        let (actor, target) = self
            .standings(audit.actor, audit.target, order.facts_room)
            .await?;
        let same = |now: Option<Standing>, seen: &str| now.is_some_and(|now| now.seen() == seen);
        if !same(actor, &order.actor) || !same(target, &order.target) {
            return Ok(Acted::Changed);
        }
        match &order.effect {
            Effect::DeleteMessage(_) => Ok(Acted::NoMessage),
            Effect::Transfer { max_owned } => {
                let owned = self
                    .count(
                        "SELECT COUNT(*) AS count FROM chat_rooms WHERE owner_id = ?1",
                        vec![id(audit.target)],
                    )
                    .await?;
                Ok(if owned >= *max_owned {
                    Acted::RoomLimit
                } else {
                    Acted::Changed
                })
            }
            Effect::Role {
                stepping_down: true,
                ..
            } => Ok(Acted::LastAdmin),
            _ => Ok(Acted::Changed),
        }
    }

    async fn audit(
        &self,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> StoreResult<Vec<AuditRecord>> {
        let rows: Vec<AuditRow> = self.all("chat_audit", sql, values).await?;
        rows.into_iter().map(AuditRow::into_record).collect()
    }
}

/// The statements that do an order once it is claimed.
fn effects(order: &Order, claim: &JsValue) -> Vec<(&'static str, Vec<JsValue>)> {
    let audit = &order.audit;
    let claim = claim.clone();
    let room = audit.room.map_or(JsValue::NULL, id);
    let target = id(audit.target);
    let rank = JsValue::from(audit.authority as u8);
    let in_room = || vec![claim.clone(), room.clone(), target.clone()];
    let with = |more: Vec<JsValue>| in_room().into_iter().chain(more).collect::<Vec<_>>();
    let mark = |who: JsValue| {
        (
            sql::MARK,
            vec![claim.clone(), room.clone(), who, time(audit.at)],
        )
    };
    match &order.effect {
        Effect::DeleteMessage(message) => vec![
            (
                sql::DELETE_MESSAGE,
                vec![
                    claim.clone(),
                    room.clone(),
                    number(*message),
                    time(audit.at),
                ],
            ),
            (sql::DROP_REACTIONS, vec![claim.clone(), number(*message)]),
            (sql::DROP_MENTIONS, vec![claim.clone(), number(*message)]),
            (
                sql::TOUCH_REPLIES,
                vec![claim.clone(), room.clone(), number(*message)],
            ),
        ],
        Effect::TimeOut(until) => vec![
            (
                sql::TIME_OUT,
                with(vec![
                    optional_time(*until),
                    until.map_or(JsValue::NULL, |_| rank),
                ]),
            ),
            (sql::DROP_TYPING, in_room()),
            mark(target.clone()),
        ],
        Effect::ShutOut(kind) => vec![
            (sql::SHUT_OUT, with(vec![text(kind.as_str()), rank])),
            (sql::DROP_MEMBER, in_room()),
            (sql::DROP_TYPING, in_room()),
            (sql::DROP_NOTICES, in_room()),
            mark(target.clone()),
        ],
        Effect::Readmit => vec![
            (sql::SHUT_OUT, with(vec![JsValue::NULL, JsValue::NULL])),
            (sql::ADD_MEMBER, with(vec![time(audit.at)])),
            mark(target.clone()),
        ],
        Effect::Moderator(on) => vec![
            (sql::SET_MODERATOR, with(vec![JsValue::from(u8::from(*on))])),
            mark(target.clone()),
        ],
        Effect::Transfer { .. } => vec![
            (sql::TRANSFER, in_room()),
            (sql::SET_MODERATOR, with(vec![JsValue::from(0)])),
            (
                sql::ADD_MEMBER,
                vec![claim.clone(), room.clone(), id(audit.actor), time(audit.at)],
            ),
            mark(target.clone()),
            mark(id(audit.actor)),
        ],
        // The schema's ON DELETE CASCADE removes everything in it.
        Effect::DeleteRoom => vec![(sql::DELETE_ROOM, vec![claim.clone(), room.clone()])],
        Effect::Suspend(until) => vec![(
            sql::SUSPEND,
            vec![
                claim.clone(),
                target.clone(),
                optional_time(*until),
                until.map_or(JsValue::NULL, |_| rank),
            ],
        )],
        Effect::Role { role, .. } => vec![(
            sql::SET_ROLE,
            vec![
                claim.clone(),
                target.clone(),
                optional_text((*role != PlatformRole::Member).then(|| role.as_str())),
            ],
        )],
    }
}

#[async_trait]
impl ModerationStore for D1Store {
    async fn standings(
        &self,
        actor: AccountId,
        target: AccountId,
        room: Option<RoomId>,
    ) -> StoreResult<(Option<Standing>, Option<Standing>)> {
        let row: FactsRow = self
            .first(
                "chat_standings",
                sql::FACTS,
                vec![id(actor), id(target), room.map_or(JsValue::NULL, id)],
            )
            .await?
            .ok_or(StoreError)?;
        Ok((
            row.actor.map(Standing::read).transpose()?,
            row.target.map(Standing::read).transpose()?,
        ))
    }

    async fn act(&self, order: &Order) -> StoreResult<Acted> {
        let audit = &order.audit;
        let claim = id(uuid::Uuid::new_v4());
        let (max_owned, last_admin) = match &order.effect {
            Effect::Transfer { max_owned } => (JsValue::from(*max_owned), 0),
            Effect::Role { stepping_down, .. } => (JsValue::NULL, u8::from(*stepping_down)),
            _ => (JsValue::NULL, 0),
        };
        let mut statements = vec![(
            sql::CLAIM,
            vec![
                claim.clone(),
                text(audit.action.as_str()),
                text(audit.authority.authority()),
                id(audit.actor),
                id(audit.target),
                audit.room.map_or(JsValue::NULL, id),
                audit.message.map_or(JsValue::NULL, number),
                optional_text(audit.reason.as_deref()),
                optional_time(audit.until),
                optional_text(audit.detail),
                time(audit.at),
                audit.report.map_or(JsValue::NULL, number),
                text(&order.actor),
                text(&order.target),
                max_owned,
                JsValue::from(last_admin),
                order.facts_room.map_or(JsValue::NULL, id),
            ],
        )];
        statements.extend(effects(order, &claim));
        let results = self.batch("moderate_chat", statements).await?;
        if Self::changed(&results, 0, "moderate_chat")? > 0 {
            return Ok(Acted::Done);
        }
        self.refused(order).await
    }

    async fn people(
        &self,
        room: RoomId,
        now: Timestamp,
        limit: u32,
    ) -> StoreResult<Vec<PersonRecord>> {
        let rows: Vec<PersonRow> = self
            .all(
                "chat_people",
                sql::PEOPLE,
                vec![id(room), time(now), JsValue::from(limit)],
            )
            .await?;
        rows.into_iter().map(PersonRow::into_record).collect()
    }

    async fn person(
        &self,
        who: Who<'_>,
        room: Option<RoomId>,
    ) -> StoreResult<Option<PersonRecord>> {
        let (account, name) = match who {
            Who::Id(account) => (id(account), JsValue::NULL),
            Who::Named(key) => (JsValue::NULL, text(key)),
        };
        let row: Option<PersonRow> = self
            .first(
                "chat_person",
                sql::PERSON,
                vec![account, name, room.map_or(JsValue::NULL, id)],
            )
            .await?;
        row.map(PersonRow::into_record).transpose()
    }

    async fn staff(&self, limit: u32) -> StoreResult<Vec<PersonRecord>> {
        let rows: Vec<PersonRow> = self
            .all("chat_staff", sql::STAFF, vec![JsValue::from(limit)])
            .await?;
        rows.into_iter().map(PersonRow::into_record).collect()
    }

    async fn room_audit(
        &self,
        room: RoomId,
        before: i64,
        limit: u32,
    ) -> StoreResult<Vec<AuditRecord>> {
        self.audit(
            sql::ROOM_AUDIT,
            vec![id(room), number(before), JsValue::from(limit)],
        )
        .await
    }

    async fn platform_audit(
        &self,
        before: i64,
        limit: u32,
        admin: bool,
    ) -> StoreResult<Vec<AuditRecord>> {
        self.audit(
            sql::PLATFORM_AUDIT,
            vec![
                number(before),
                JsValue::from(limit),
                JsValue::from(u8::from(admin)),
            ],
        )
        .await
    }

    async fn leave(&self, room: RoomId, account: AccountId, now: Timestamp) -> StoreResult<Left> {
        let values = || vec![id(room), id(account)];
        let results = self
            .batch(
                "leave_chat_room",
                vec![
                    (sql::LEFT, vec![id(room), id(account), time(now)]),
                    (sql::LEAVE, values()),
                    (
                        "DELETE FROM chat_typing WHERE room_id = ?1 AND account_id = ?2",
                        values(),
                    ),
                ],
            )
            .await?;
        if Self::changed(&results, 0, "leave_chat_room")? > 0 {
            return Ok(Left::Done);
        }
        let owner: Option<OwnerRow> = self
            .first(
                "chat_room_owner",
                "SELECT owner_id FROM chat_rooms WHERE id = ?1",
                vec![id(room)],
            )
            .await?;
        Ok(match owner {
            Some(row) if row.owner_id == account.to_string() => Left::Owner,
            _ => Left::Outside,
        })
    }

    async fn return_to(&self, room: RoomId, account: AccountId) -> StoreResult<()> {
        self.changes(
            "return_to_chat_room",
            sql::RETURN,
            vec![id(room), id(account)],
        )
        .await
        .map(drop)
    }

    async fn delete_stale(&self, audit_before: Timestamp, now: Timestamp) -> StoreResult<()> {
        self.batch(
            "delete_stale_moderation",
            vec![
                (
                    "DELETE FROM chat_audit WHERE created_at < ?1",
                    vec![time(audit_before)],
                ),
                // Standings that no longer say anything.
                (
                    "DELETE FROM chat_standings WHERE moderator = 0 AND shut_out IS NULL \
                     AND left_at IS NULL AND COALESCE(timed_out_until, 0) <= ?1",
                    vec![time(now)],
                ),
            ],
        )
        .await
        .map(drop)
    }
}
