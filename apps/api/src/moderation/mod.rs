//! Platform roles, and what people with power over others do with it: in a room (timing out,
//! removing, banning, letting back in, appointing moderators, handing the room over, deleting
//! messages) and on the platform (suspending an account from chat, giving roles). Everything done
//! is recorded in an append-only log, in the transaction that does it ([ADR 0017]).
//!
//! `standing` holds the permission matrix. `decide` applies it: it reads what is known about both
//! people, decides in Rust, and has the store act only while that is still so, again up to
//! `TRIES` times when it changed meanwhile. No role ever comes from the client. Someone who
//! cannot open a room is told it does not exist, as everywhere in chat.
//!
//! [ADR 0017]: ../../../../docs/decisions/0017-chat-moderation.md

/// Durations that statements and Rust share, in milliseconds.
macro_rules! report_stands_for_ms {
    () => {
        86_400_000
    };
}
macro_rules! view_recorded_for_ms {
    () => {
        3_600_000
    };
}

pub mod block_sql;
pub mod blocks;
pub mod platform;
pub mod report_sql;
pub mod reports;
pub mod room;
pub mod sql;
pub mod standing;
pub mod store;

use std::time::Duration;

use utoipa::ToSchema;

use crate::{
    AppState,
    chat::ChatServices,
    clock::{Timestamp, days},
    error::ApiError,
    limits::Action,
    schema::{bounded, named_schema, string, wire_enum, words},
    store::{AccountId, AuditId, ReportId, StoreError},
};
use standing::{Rank, Refusal, Standing};
use store::{Acted, Effect, Order, Scope};

/// The audit log is kept this long; a database trigger refuses to delete anything younger.
pub const AUDIT_RETENTION: Duration = days(365);
/// People listed at most, of a room or of the staff.
pub const MAX_PEOPLE: u32 = 200;
/// Entries of the log on a page.
pub const AUDIT_PAGE: u32 = 50;
/// Until when a suspension without an end lasts: the year 9999.
pub const FOREVER: Timestamp = Timestamp::from_unix_ms(253_402_300_799_000);
/// How often an action is decided again because a role, ban or ownership changed meanwhile.
const TRIES: usize = 3;

words!(
    /// Why something was done, kept in the log.
    Reason,
    200,
    |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" "),
    "Why, kept in the log. One line."
);
bounded!(
    /// How long someone is timed out.
    TimeOutMinutes,
    28 * 24 * 60,
    "How long, in minutes; four weeks at most."
);
bounded!(
    /// How long someone is suspended, when it has an end.
    SuspensionDays,
    365,
    "How long, in days."
);

wire_enum!(
    /// What an account is on the platform. Moderators and admins moderate every public room.
    PlatformRole {
        Member = "member",
        Moderator = "moderator",
        Admin = "admin",
    }
);

wire_enum!(
    /// What someone is in a room.
    RoomRole {
        Owner = "owner",
        Moderator = "moderator",
        Member = "member",
    }
);

wire_enum!(
    /// How someone was shut out of a room. Neither comes back with the password. Moderators let
    /// people they removed back in; only the owner or staff lift a ban.
    ShutOut {
        Removed = "removed",
        Banned = "banned",
    }
);

wire_enum!(
    /// What someone with power in a room can do to a person there.
    RoomAction {
        DeleteMessage = "delete_message",
        TimeOut = "time_out",
        EndTimeOut = "end_time_out",
        Remove = "remove",
        Ban = "ban",
        Readmit = "readmit",
        MakeModerator = "make_moderator",
        UnmakeModerator = "unmake_moderator",
        /// Gives them the room.
        Transfer = "transfer",
    }
);

wire_enum!(
    /// What the log records.
    AuditAction {
        DeleteMessage = "delete_message",
        TimeOut = "time_out",
        EndTimeOut = "end_time_out",
        Remove = "remove",
        Ban = "ban",
        Readmit = "readmit",
        MakeModerator = "make_moderator",
        UnmakeModerator = "unmake_moderator",
        Transfer = "transfer",
        DeleteRoom = "delete_room",
        Suspend = "suspend",
        EndSuspension = "end_suspension",
        SetRole = "set_role",
        ViewReport = "view_report",
        CloseReport = "close_report",
        ReopenReport = "reopen_report",
    }
);

wire_enum!(
    /// What someone acted as.
    Authority {
        Owner = "owner",
        Moderator = "moderator",
        StaffModerator = "staff_moderator",
        Admin = "admin",
        /// The command that made the first admin.
        Operator = "operator",
    }
);

named_schema!(
    AccountId,
    string()
        .pattern(Some(crate::schema::UUID_PATTERN))
        .description(Some(
            "Names a person in requests. It stays when they change their username."
        ))
);

/// Storage failures are logged by the adapter and reported as a chat outage.
pub(crate) fn unavailable(_: StoreError) -> ApiError {
    ApiError::ChatUnavailable
}

impl From<Refusal> for ApiError {
    fn from(refusal: Refusal) -> Self {
        match refusal {
            Refusal::UnknownRoom => Self::UnknownRoom,
            Refusal::UnknownPerson => Self::UnknownPerson,
            Refusal::Forbidden => Self::NotAllowed,
            Refusal::Pointless => Self::AlreadySo,
        }
    }
}

impl From<standing::Bar> for ApiError {
    fn from(bar: standing::Bar) -> Self {
        match bar {
            standing::Bar::Outside => Self::UnknownRoom,
            standing::Bar::TimedOut(_) => Self::TimedOut,
            standing::Bar::Suspended => Self::ChatSuspended,
        }
    }
}

/// What is done, to whom, where and why.
pub(crate) struct Deed {
    pub actor: AccountId,
    pub target: AccountId,
    pub scope: Scope,
    pub report: Option<ReportId>,
    pub reason: Option<Reason>,
    pub effect: Effect,
}

/// Does the deed if `permit` lets the actor do it to the target, as one step that a concurrent
/// change cannot pass.
pub(crate) async fn decide(
    state: &AppState,
    chat: &ChatServices,
    deed: Deed,
    permit: impl Fn(&Standing, &Standing, Timestamp) -> Result<Rank, Refusal>,
) -> Result<(), ApiError> {
    let Deed {
        actor,
        target,
        scope,
        report,
        reason,
        effect,
    } = deed;
    state.spend(Action::Moderate, actor, 1)?;
    let now = state.services()?.clock.now();
    let facts = scope.facts();
    for _ in 0..TRIES {
        let (by, of) = chat
            .moderation
            .standings(actor, target, facts)
            .await
            .map_err(unavailable)?;
        let by = by.ok_or(ApiError::Unauthenticated)?;
        if facts.is_some() && !by.can_open() {
            return Err(ApiError::UnknownRoom);
        }
        let of = of.ok_or(ApiError::UnknownPerson)?;
        let order = Order {
            authority: permit(&by, &of, now)?,
            actor,
            target,
            scope,
            report,
            reason: reason.clone(),
            effect: effect.clone(),
            at: now,
            actor_seen: by.seen().to_owned(),
            target_seen: of.seen().to_owned(),
        };
        match chat.moderation.act(&order).await.map_err(unavailable)? {
            Acted::Done => {
                tracing::info!(action = effect.action().as_str(), "chat_moderated");
                return Ok(());
            }
            Acted::Changed => {}
            Acted::LastAdmin => return Err(ApiError::LastAdmin),
            Acted::NoMessage => return Err(ApiError::UnknownMessage),
            Acted::RoomLimit => return Err(ApiError::TheirRoomLimit),
        }
    }
    // Somebody keeps changing what this depends on; nothing was done.
    Err(ApiError::ChatUnavailable)
}

/// The first `size` of what was read with one more, and whether there is more.
pub(crate) fn page<T>(mut records: Vec<T>, size: u32) -> (Vec<T>, bool) {
    let has_more = records.len() > size as usize;
    records.truncate(size as usize);
    (records, has_more)
}

/// Rooms and people as they appear beside an action.
#[derive(Debug, serde::Serialize, ToSchema)]
pub struct AuditEntry {
    id: AuditId,
    action: AuditAction,
    authority: Authority,
    /// Who did it, as they were named then. Absent for staff in a room's own log.
    #[serde(skip_serializing_if = "Option::is_none")]
    actor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    target: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    room: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
    /// Until when, for a timeout or a suspension with an end.
    #[serde(skip_serializing_if = "Option::is_none")]
    until_ms: Option<Timestamp>,
    /// The role given.
    #[serde(skip_serializing_if = "Option::is_none")]
    role: Option<PlatformRole>,
    at_ms: Timestamp,
}

impl AuditEntry {
    fn new(record: store::AuditRecord, hide_staff: bool) -> Self {
        let staff = !matches!(record.authority, Authority::Owner | Authority::Moderator);
        Self {
            id: record.seq,
            action: record.action,
            authority: record.authority,
            actor: record.actor.filter(|_| !(hide_staff && staff)),
            target: record.target,
            room: record.room,
            reason: record.reason,
            until_ms: record.until.filter(|until| *until != FOREVER),
            role: record.role,
            at_ms: record.at,
        }
    }
}

#[derive(Debug, serde::Serialize, ToSchema)]
pub struct AuditLog {
    /// Newest first.
    #[schema(max_items = 50)]
    entries: Vec<AuditEntry>,
    /// True when older entries exist; request them with `before` set to the last id.
    has_more: bool,
}

impl AuditLog {
    fn new(records: Vec<store::AuditRecord>, hide_staff: bool) -> Self {
        let (records, has_more) = page(records, AUDIT_PAGE);
        Self {
            entries: records
                .into_iter()
                .map(|record| AuditEntry::new(record, hide_staff))
                .collect(),
            has_more,
        }
    }
}

#[derive(Debug, serde::Deserialize, utoipa::IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct AuditQuery {
    /// Only entries older than this id.
    before: Option<AuditId>,
}

impl AuditQuery {
    fn before(&self) -> AuditId {
        self.before.unwrap_or(AuditId::MAX)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reasons_are_one_line_within_the_limit() {
        let reason = |text: &str| Reason::try_from(text.to_owned()).ok();
        assert_eq!(reason("  a \n b ").unwrap().as_str(), "a b");
        assert_eq!(reason("   "), None);
        assert!(reason(&"x".repeat(Reason::MAX_CHARS)).is_some());
        assert_eq!(reason(&"x".repeat(Reason::MAX_CHARS + 1)), None);
    }

    /// Utoipa needs literal limits, so the contract is checked against the constants here.
    #[test]
    fn the_contract_states_the_moderation_limits() {
        let document = serde_json::to_value(crate::openapi()).unwrap();
        let most = |schema: &str, property: &str| {
            document["components"]["schemas"][schema]["properties"][property]["maxItems"]
                .as_u64()
                .unwrap()
        };
        for (schema, property, limit) in [
            ("AuditLog", "entries", AUDIT_PAGE),
            ("RoomPeople", "people", MAX_PEOPLE),
            ("Staff", "people", MAX_PEOPLE),
            ("ReportPage", "reports", reports::REPORT_PAGE),
            ("ReportDetail", "reporters", reports::MAX_REPORTERS),
            ("ReportDetail", "context", 2 * reports::REPORT_CONTEXT + 1),
            ("BlockList", "people", blocks::MAX_BLOCKS),
        ] {
            assert_eq!(
                most(schema, property),
                u64::from(limit),
                "{schema}.{property}"
            );
        }
        for (schema, property, all) in [
            ("RoomPerson", "actions", RoomAction::ALL.len()),
            ("PlatformPerson", "may_become", PlatformRole::ALL.len()),
            ("Report", "reasons", reports::ReportReason::ALL.len()),
        ] {
            assert_eq!(most(schema, property), all as u64, "{schema}.{property}");
        }
    }
}
