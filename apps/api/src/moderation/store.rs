//! Persistence for moderation: the `ModerationStore` port and its records. D1 in Workers; the
//! memory adapter for tests is the chat's (`chat::store`), whose rooms it moderates.

use async_trait::async_trait;

use super::{AuditAction, Authority, PlatformRole, ShutOut, standing::Rank, standing::Standing};
use crate::{
    auth::credentials::Username,
    clock::Timestamp,
    store::{AccountId, AvatarId, MessageId, RoomId, StoreResult},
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewAudit {
    pub action: AuditAction,
    pub authority: Rank,
    pub actor: AccountId,
    pub target: AccountId,
    pub room: Option<RoomId>,
    pub message: Option<MessageId>,
    pub report: Option<i64>,
    pub reason: Option<String>,
    pub until: Option<Timestamp>,
    pub detail: Option<&'static str>,
    pub at: Timestamp,
}

/// An action that was decided, with the facts it was decided on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Order {
    pub audit: NewAudit,
    /// The room the facts are about; none for a decision of the platform's.
    pub facts_room: Option<RoomId>,
    pub actor: String,
    pub target: String,
    pub effect: Effect,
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
    pub seq: i64,
    pub action: AuditAction,
    pub authority: Authority,
    pub actor: Option<String>,
    pub target: Option<String>,
    pub room: Option<String>,
    pub reason: Option<String>,
    pub until: Option<Timestamp>,
    pub detail: Option<String>,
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
        before: i64,
        limit: u32,
    ) -> StoreResult<Vec<AuditRecord>>;
    /// The platform's log before `before`, newest first. Only admins see roles given and reports
    /// opened.
    async fn platform_audit(
        &self,
        before: i64,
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
