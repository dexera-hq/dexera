//! Persistence for moderation: the `ModerationStore` port and its records. D1 in Workers; the
//! memory adapter for tests is the chat's (`chat::store`), whose rooms it moderates.

use async_trait::async_trait;

use super::{
    AuditAction, Authority, PlatformRole, Reason, ShutOut,
    standing::{Rank, Standing},
};
use crate::{
    auth::credentials::Username,
    clock::Timestamp,
    store::{AccountId, AuditId, AvatarId, MessageId, ReportId, RoomId, StoreResult},
};

/// What an action changes, beside its record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Effect {
    DeleteMessage(MessageId),
    /// Until when they may not speak; none ends it.
    TimeOut(Option<Timestamp>),
    ShutOut(ShutOut),
    Readmit,
    Moderator(bool),
    /// The room becomes the target's, unless they own this many.
    Transfer {
        max_owned: u32,
    },
    DeleteRoom,
    /// Until when they may take part in no room; none ends it.
    Suspend(Option<Timestamp>),
    Role {
        role: PlatformRole,
        /// An admin gives up their own.
        stepping_down: bool,
    },
}

impl Effect {
    /// What the log records. Everything else it says of an action follows from the effect too.
    pub const fn action(&self) -> AuditAction {
        match self {
            Self::DeleteMessage(_) => AuditAction::DeleteMessage,
            Self::TimeOut(Some(_)) => AuditAction::TimeOut,
            Self::TimeOut(None) => AuditAction::EndTimeOut,
            Self::ShutOut(ShutOut::Removed) => AuditAction::Remove,
            Self::ShutOut(ShutOut::Banned) => AuditAction::Ban,
            Self::Readmit => AuditAction::Readmit,
            Self::Moderator(true) => AuditAction::MakeModerator,
            Self::Moderator(false) => AuditAction::UnmakeModerator,
            Self::Transfer { .. } => AuditAction::Transfer,
            Self::DeleteRoom => AuditAction::DeleteRoom,
            Self::Suspend(Some(_)) => AuditAction::Suspend,
            Self::Suspend(None) => AuditAction::EndSuspension,
            Self::Role { .. } => AuditAction::SetRole,
        }
    }

    /// The message it deletes.
    pub const fn message(&self) -> Option<MessageId> {
        match self {
            Self::DeleteMessage(message) => Some(*message),
            _ => None,
        }
    }

    /// Until when it holds.
    pub const fn until(&self) -> Option<Timestamp> {
        match self {
            Self::TimeOut(until) | Self::Suspend(until) => *until,
            _ => None,
        }
    }

    /// The platform role it gives.
    pub const fn role(&self) -> Option<PlatformRole> {
        match self {
            Self::Role { role, .. } => Some(*role),
            _ => None,
        }
    }
}

/// Who decides who stands where, which the facts are read from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    Room(RoomId),
    /// The platform, about something in a room or about nothing of one.
    Platform {
        about: Option<RoomId>,
    },
}

impl Scope {
    /// Where it is done, as the log has it.
    pub const fn room(self) -> Option<RoomId> {
        match self {
            Self::Room(room) => Some(room),
            Self::Platform { about } => about,
        }
    }

    /// The room the facts are about; none for a decision of the platform's.
    pub const fn facts(self) -> Option<RoomId> {
        match self {
            Self::Room(room) => Some(room),
            Self::Platform { .. } => None,
        }
    }
}

/// An action that was decided, with the facts it was decided on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Order {
    pub authority: Rank,
    pub actor: AccountId,
    pub target: AccountId,
    pub scope: Scope,
    pub report: Option<ReportId>,
    pub reason: Option<Reason>,
    pub effect: Effect,
    pub at: Timestamp,
    /// The facts about the actor, and about the target, as they were read.
    pub actor_seen: String,
    pub target_seen: String,
}

/// What became of an order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Acted {
    Done,
    /// The facts changed since they were read: nothing was done, and it must be decided again.
    Changed,
    /// The only admin cannot step down.
    LastAdmin,
    /// The message is gone or is not the target's.
    NoMessage,
    /// The target owns as many rooms as anyone may.
    RoomLimit,
}

/// Someone as a list shows them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PersonRecord {
    pub id: AccountId,
    pub name: Option<Username>,
    pub avatar: Option<AvatarId>,
    pub standing: Standing,
}

/// Whom a lookup names.
#[derive(Debug, Clone, Copy)]
pub enum Who<'a> {
    Id(AccountId),
    /// By their username's key.
    Named(&'a str),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuditRecord {
    pub seq: AuditId,
    pub action: AuditAction,
    pub authority: Authority,
    pub actor: Option<String>,
    pub target: Option<String>,
    pub room: Option<String>,
    pub reason: Option<String>,
    pub until: Option<Timestamp>,
    /// The platform role given.
    pub role: Option<PlatformRole>,
    pub at: Timestamp,
}

/// What became of leaving a room.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Left {
    Done,
    /// They own it, so they hand it over or delete it first.
    Owner,
    /// They cannot open it.
    Outside,
}

#[async_trait]
pub trait ModerationStore: Send + Sync {
    /// What is known about the actor and the target, on the platform and in `room`.
    async fn standings(
        &self,
        actor: AccountId,
        target: AccountId,
        room: Option<RoomId>,
    ) -> StoreResult<(Option<Standing>, Option<Standing>)>;
    /// Does the order with its record, as one step, while the facts it was decided on still hold.
    async fn act(&self, order: &Order) -> StoreResult<Acted>;
    /// Everyone the room holds something about.
    async fn people(
        &self,
        room: RoomId,
        now: Timestamp,
        limit: u32,
    ) -> StoreResult<Vec<PersonRecord>>;
    async fn person(&self, who: Who<'_>, room: Option<RoomId>)
    -> StoreResult<Option<PersonRecord>>;
    async fn staff(&self, limit: u32) -> StoreResult<Vec<PersonRecord>>;
    /// The room's log before `before`, newest first.
    async fn room_audit(
        &self,
        room: RoomId,
        before: AuditId,
        limit: u32,
    ) -> StoreResult<Vec<AuditRecord>>;
    /// The platform's log before `before`, newest first. Only admins see roles given and reports
    /// opened.
    async fn platform_audit(
        &self,
        before: AuditId,
        limit: u32,
        admin: bool,
    ) -> StoreResult<Vec<AuditRecord>>;
    /// Leaves the room, with any role in it.
    async fn leave(&self, room: RoomId, account: AccountId, now: Timestamp) -> StoreResult<Left>;
    /// Comes back to a public room that was left.
    async fn return_to(&self, room: RoomId, account: AccountId) -> StoreResult<()>;
    /// Removes what its retention ended. Run from the scheduled handler.
    async fn delete_stale(&self, audit_before: Timestamp, now: Timestamp) -> StoreResult<()>;
}
