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
    schema::{named_schema, string, wire_enum},
    store::{AccountId, MessageId, RoomId, StoreError},
};
use standing::{Rank, Refusal, Standing};
use store::{Acted, Effect, NewAudit, Order};

/// The audit log is kept this long; a database trigger refuses to delete anything younger.
pub const AUDIT_RETENTION: Duration = days(365);
/// People listed at most, of a room or of the staff.
pub const MAX_PEOPLE: u32 = 200;
/// Entries of the log on a page.
pub const AUDIT_PAGE: u32 = 50;
pub const MAX_REASON_CHARS: usize = 200;
/// The longest a person can be timed out, four weeks.
pub const MAX_TIME_OUT_MINUTES: u32 = 28 * 24 * 60;
pub const MAX_SUSPENSION_DAYS: u32 = 365;
/// Until when a suspension without an end lasts: the year 9999.
pub const FOREVER: Timestamp = Timestamp::from_unix_ms(253_402_300_799_000);
/// How often an action is decided again because a role, ban or ownership changed meanwhile.
const TRIES: usize = 3;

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

impl From<RoomAction> for AuditAction {
    fn from(action: RoomAction) -> Self {
        match action {
            RoomAction::DeleteMessage => Self::DeleteMessage,
            RoomAction::TimeOut => Self::TimeOut,
            RoomAction::EndTimeOut => Self::EndTimeOut,
            RoomAction::Remove => Self::Remove,
            RoomAction::Ban => Self::Ban,
            RoomAction::Readmit => Self::Readmit,
            RoomAction::MakeModerator => Self::MakeModerator,
            RoomAction::UnmakeModerator => Self::UnmakeModerator,
            RoomAction::Transfer => Self::Transfer,
        }
    }
}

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

/// A reason as stored: one line, none when empty.
pub(crate) fn reason(value: Option<&str>) -> Result<Option<String>, ApiError> {
    let line = value
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if line.chars().count() > MAX_REASON_CHARS {
        return Err(ApiError::InvalidRequest);
    }
    Ok((!line.is_empty()).then_some(line))
}

/// What is done, to whom and where.
pub(crate) struct Deed {
    pub action: AuditAction,
    pub actor: AccountId,
    pub target: AccountId,
    pub room: Option<RoomId>,
    /// Whether the room decides who stands where; otherwise the platform does.
    pub in_room: bool,
    pub message: Option<MessageId>,
    pub report: Option<i64>,
    pub reason: Option<String>,
    pub until: Option<Timestamp>,
    pub detail: Option<&'static str>,
}

/// Decides the deed and does it, as one step that a concurrent change cannot pass. Answers what
/// the person acted as.
pub(crate) async fn decide(
    state: &AppState,
    chat: &ChatServices,
    deed: Deed,
    decision: impl Fn(&Standing, &Standing, Timestamp) -> Result<(Rank, Effect), Refusal>,
) -> Result<(), ApiError> {
    state.spend(Action::Moderate, deed.actor, 1)?;
    let now = state.services()?.clock.now();
    let room = deed.room.filter(|_| deed.in_room);
    for _ in 0..TRIES {
        let (actor, target) = chat
            .moderation
            .standings(deed.actor, deed.target, room)
            .await
            .map_err(unavailable)?;
        let actor = actor.ok_or(ApiError::Unauthenticated)?;
        if room.is_some() && !actor.can_open() {
            return Err(ApiError::UnknownRoom);
        }
        let target = target.ok_or(ApiError::UnknownPerson)?;
        let (rank, effect) = decision(&actor, &target, now)?;
        let order = Order {
            audit: NewAudit {
                action: deed.action,
                authority: rank,
                actor: deed.actor,
                target: deed.target,
                room: deed.room,
                message: deed.message,
                report: deed.report,
                reason: deed.reason.clone(),
                until: deed.until,
                detail: deed.detail,
                at: now,
            },
            facts_room: room,
            actor: actor.seen().to_owned(),
            target: target.seen().to_owned(),
            effect,
        };
        match chat.moderation.act(&order).await.map_err(unavailable)? {
            Acted::Done => {
                tracing::info!(action = deed.action.as_str(), "chat_moderated");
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

/// Rooms and people as they appear beside an action.
#[derive(Debug, serde::Serialize, ToSchema)]
pub struct AuditEntry {
    #[schema(minimum = 1)]
    id: i64,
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
            role: record.detail.as_deref().and_then(PlatformRole::parse),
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
    fn new(mut records: Vec<store::AuditRecord>, hide_staff: bool) -> Self {
        let has_more = records.len() > AUDIT_PAGE as usize;
        records.truncate(AUDIT_PAGE as usize);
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
    #[param(minimum = 1)]
    before: Option<i64>,
}

impl AuditQuery {
    fn before(&self) -> i64 {
        // As far as a number can be bound exactly.
        self.before.unwrap_or(i64::from(u32::MAX) << 20)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reasons_are_one_line_within_the_limit() {
        assert_eq!(reason(Some("  a \n b ")), Ok(Some("a b".into())));
        assert_eq!(reason(Some("   ")), Ok(None));
        assert_eq!(reason(None), Ok(None));
        assert!(reason(Some(&"x".repeat(MAX_REASON_CHARS + 1))).is_err());
    }
}
