//! Persistence for chat rooms, members and messages: the `ChatStore` port and its records.
//! The in-memory adapter for tests is `memory`; the D1 adapter lives in `worker_entry`.

use async_trait::async_trait;

pub use super::memory::MemoryChatStore;
use super::{MarketPing, Mentions, Reaction, RoomName};
use crate::{
    auth::credentials::{RoomPasswordDigest, Username},
    clock::Timestamp,
    limits::{Admission, Window},
    moderation::{
        PlatformRole,
        standing::{Bar, Rank},
    },
    store::{AccountId, AvatarId, MessageId, Revision, RoomId, StoreResult},
};

/// A room as its viewer may see it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoomRecord {
    pub id: RoomId,
    pub name: RoomName,
    pub private: bool,
    pub owner: AccountId,
    /// Whether the viewer moderates it by appointment.
    pub moderator: bool,
    /// Until when the viewer may not speak there.
    pub timed_out_until: Option<Timestamp>,
    /// Whether the viewer left it.
    pub left: bool,
}

impl RoomRecord {
    /// What the viewer, who has `role` on the platform, acts in it as.
    pub fn power(&self, viewer: AccountId, role: PlatformRole, now: Timestamp) -> Rank {
        if self.timed_out_until.is_some_and(|until| until > now) {
            return Rank::Member;
        }
        let here = if self.owner == viewer {
            Rank::Owner
        } else if self.moderator {
            Rank::Moderator
        } else {
            Rank::Member
        };
        if self.private {
            here
        } else {
            here.max(role.into())
        }
    }
}

/// A room with its password digest, for checking a join request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredRoom {
    pub room: RoomRecord,
    pub password: Option<RoomPasswordDigest>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewRoom {
    pub id: RoomId,
    pub name: RoomName,
    pub owner: AccountId,
    /// Present for a private room.
    pub password: Option<RoomPasswordDigest>,
    pub created_at: Timestamp,
}

/// What happened to a room creation, decided in one atomic step.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CreatedRoom {
    Created,
    /// Another room, public or private, already has the name.
    NameTaken,
    /// The owner already has the most rooms allowed.
    LimitReached,
    /// The owner is suspended from chat.
    Suspended,
}

/// What happened to a post.
#[derive(Debug, Clone, Copy)]
pub enum Posted {
    /// Stored, or refused by a limit.
    Decided(Admission<MessageId>),
    Barred(Bar),
}

/// What a deleted message that never was one tells streams. Nobody is sent it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Marker {
    /// What its author may do in the room changed.
    Standing,
    /// The message it answers was reported, or its report was closed.
    Report,
}

impl Marker {
    /// The marker of a stored message, which has no time.
    pub(crate) fn of(body: &str, created_at: Timestamp, deleted: bool) -> Option<Self> {
        if !deleted || created_at.unix_ms() != 0 {
            return None;
        }
        [Self::Standing, Self::Report]
            .into_iter()
            .find(|marker| marker.body() == body)
    }

    pub(crate) const fn body(self) -> &'static str {
        match self {
            Self::Standing => "standing",
            Self::Report => "report",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct NewMessage {
    pub room: RoomId,
    pub author: AccountId,
    pub body: String,
    /// A message in the same room this one replies to.
    pub reply_to: Option<MessageId>,
    pub created_at: Timestamp,
    /// Snapshot market pings resolved when posted.
    pub pings: Vec<MarketPing>,
}

/// The message a reply answers, as its author's name and picture and the start of its text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReplyRecord {
    pub id: MessageId,
    pub author: AccountId,
    pub author_name: Option<Username>,
    pub author_avatar: Option<AvatarId>,
    /// Empty once the message is deleted.
    pub body: String,
    pub deleted: bool,
    pub blocked: bool,
}

/// How many people added one kind of reaction to a message, in the order the kinds were first
/// added.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReactionCount {
    pub reaction: Reaction,
    pub count: u32,
    /// True when the viewer is one of them.
    pub mine: bool,
}

/// A stored message with its author's current username and picture, as one viewer sees it.
#[derive(Debug, Clone, PartialEq)]
pub struct MessageRecord {
    /// Increases with every message in every room, so it orders and pages a room's messages.
    pub id: MessageId,
    /// The room's revision of the message's latest change: its post, an edit, a reaction or its
    /// deletion. Streams send changes in revision order.
    pub revision: Revision,
    pub author: AccountId,
    /// Absent for an account made before usernames existed.
    pub author_name: Option<Username>,
    pub author_avatar: Option<AvatarId>,
    /// Empty once deleted.
    pub body: String,
    pub created_at: Timestamp,
    pub edited_at: Option<Timestamp>,
    pub deleted: bool,
    pub marker: Option<Marker>,
    /// Whether the viewer blocked the author.
    pub blocked: bool,
    /// How high its author stands when a report of it is open. A marker says it of the message it
    /// answers.
    pub reported: Option<Rank>,
    pub reply: Option<ReplyRecord>,
    pub reactions: Vec<ReactionCount>,
    pub pings: Vec<MarketPing>,
}

impl MessageRecord {
    /// Whether someone who acts as `power` is shown that it was reported.
    pub(crate) fn reported_to(&self, power: Rank) -> bool {
        self.reported.is_some_and(|author| power > author)
    }

    /// The message without what the viewer blocked.
    pub(crate) fn unblocked(mut self) -> Self {
        self.blocked = false;
        if let Some(reply) = &mut self.reply {
            reply.blocked = false;
        }
        self
    }
}

/// Which of a room's messages to read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MessageRange {
    /// The newest messages not deleted, older than the id when one is given. Returned newest
    /// first.
    Before(Option<MessageId>),
    /// Messages changed after the revision, deleted ones included. Returned by revision.
    Changed(Revision),
    /// Messages not deleted posted at or after the time. Returned oldest first.
    Since(Timestamp),
}

/// What happened to a change asked of a message by its author.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MessageChange {
    Done,
    /// No such message in the room, or it was deleted.
    NotFound,
    /// Someone else wrote it.
    NotAuthor,
    /// They may not speak in the room.
    Barred(Bar),
}

/// People typing in a room at once that a stream reads at most, to list the first few of.
pub const MAX_TYPISTS_READ: u32 = 50;

/// Someone typing in a room.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Typist {
    pub account: AccountId,
    pub name: Option<Username>,
}

/// What a stream checks cheaply each time: whether any message changed, and who is typing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoomActivity {
    /// The room's latest revision, 0 before its first message.
    pub revision: Revision,
    /// People typing other than the viewer, in the order they started; none when not asked.
    pub typists: Option<Vec<Typist>>,
}

/// Whose attempts at joining a window counts.
#[derive(Debug, Clone, Copy)]
pub enum JoinAttempt {
    /// A lookup of a room by its name, counted for the account.
    Lookup(AccountId),
    /// A password check against the room, counted whoever makes it.
    Guess { room: RoomId, by: AccountId },
}

/// The limits one message meets.
#[derive(Debug, Clone, Copy)]
pub struct MessageLimits {
    pub sent: Window,
    /// Of messages with the same text, when it is long enough to be counted.
    pub repeated: Option<Window>,
}

/// Persistence for chat. D1 in Workers, memory in tests.
#[async_trait]
pub trait ChatStore: Send + Sync {
    /// Every public room and each private room the viewer owns or joined, private ones first,
    /// then by name.
    async fn rooms(&self, viewer: AccountId, limit: u32) -> StoreResult<Vec<RoomRecord>>;
    /// Stores the room unless its name is taken or its owner already has `max_owned` rooms.
    async fn create_room(&self, room: &NewRoom, max_owned: u32) -> StoreResult<CreatedRoom>;
    /// The room whose name has this key (`RoomName::key`), public or private.
    async fn room_named(&self, key: &str) -> StoreResult<Option<StoredRoom>>;
    /// The room if the viewer may read and post in it: it is public, or they own or joined it.
    async fn accessible_room(
        &self,
        room: RoomId,
        viewer: AccountId,
    ) -> StoreResult<Option<RoomRecord>>;
    /// Adds the account to the room's members; joining twice changes nothing. False when they were
    /// shut out or are suspended.
    async fn add_member(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
    ) -> StoreResult<bool>;
    /// Atomically counts one attempt at joining, unless `window` refuses it.
    async fn admit_join(&self, attempt: JoinAttempt, window: Window) -> StoreResult<Admission>;
    /// Stores the message, at the room's next revision, unless one of `limits` refuses it;
    /// returns its id when stored. With it, in the same transaction, each account `mentions`
    /// names that can read the room, other than the author, gets a mention notification that
    /// copies the room's name, the author's name and picture and the excerpt.
    async fn insert_message_within(
        &self,
        message: &NewMessage,
        limits: &MessageLimits,
        mentions: Option<&Mentions>,
    ) -> StoreResult<Posted>;
    /// The room's messages in `range`, as `viewer` sees them.
    async fn messages(
        &self,
        room: RoomId,
        viewer: AccountId,
        range: MessageRange,
        limit: u32,
    ) -> StoreResult<Vec<MessageRecord>>;
    /// One message of the room that is not deleted, as `viewer` sees it.
    async fn message(
        &self,
        room: RoomId,
        id: MessageId,
        viewer: AccountId,
    ) -> StoreResult<Option<MessageRecord>>;
    /// Replaces the text and resolved market pings of `author`'s message and marks it edited, at
    /// the next revision.
    async fn edit_message(
        &self,
        room: RoomId,
        id: MessageId,
        author: AccountId,
        body: &str,
        pings: &[MarketPing],
        now: Timestamp,
    ) -> StoreResult<MessageChange>;
    /// Deletes `author`'s message: its text, reactions and the mention notifications it left
    /// go, and its row stays as a deletion at the next revision, for streams.
    async fn delete_message(
        &self,
        room: RoomId,
        id: MessageId,
        author: AccountId,
        now: Timestamp,
    ) -> StoreResult<MessageChange>;
    /// Adds (`on`) or removes the account's reaction, at the next revision. Adding twice changes nothing more.
    async fn set_reaction(
        &self,
        room: RoomId,
        id: MessageId,
        account: AccountId,
        reaction: Reaction,
        on: bool,
        now: Timestamp,
    ) -> StoreResult<MessageChange>;
    /// Marks the account typing in the room until `until`, if they may speak there. Renewing a mark that has not lapsed
    /// keeps when they started.
    async fn start_typing(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
        until: Timestamp,
    ) -> StoreResult<()>;
    /// Marks the account no longer typing in the room.
    async fn stop_typing(&self, room: RoomId, account: AccountId) -> StoreResult<()>;
    /// The room's latest revision and, when `max_typing` is given, up to that many people typing
    /// at `now` other than `viewer`, in the order they started.
    async fn activity(
        &self,
        room: RoomId,
        viewer: AccountId,
        now: Timestamp,
        max_typing: Option<u32>,
    ) -> StoreResult<RoomActivity>;
    /// Removes join attempts older than every limit window, and typing marks that ended.
    /// Run from the scheduled handler.
    async fn delete_stale(
        &self,
        join_attempts_before: Timestamp,
        now: Timestamp,
    ) -> StoreResult<()>;
}

/// How often streams read what.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct ChatReads {
    /// The room's revision.
    pub activity: usize,
    /// Who is typing, with it.
    pub typing: usize,
}
