//! Persistence for chat rooms, members and messages: the `ChatStore` port, its records and an
//! in-memory adapter for tests. The D1 adapter lives in `worker_entry`.

use std::sync::{Arc, Mutex};

use async_trait::async_trait;

use super::{Mentions, Reaction, RoomName, author_name};
use crate::{
    auth::credentials::{EmailAddress, RoomPasswordDigest, Username},
    clock::Timestamp,
    mock::chat::{Event, SeedPerson, SeedRoom, Seeded, SimulationStore, Target},
    notifications::store::{MemoryNotificationStore, MentionNotice, Notice},
    store::{
        AccountId, AvatarId, MemoryStore, MessageId, Revision, RoomId, StoreError, StoreResult,
    },
};

/// A room as its viewer may see it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoomRecord {
    pub id: RoomId,
    pub name: RoomName,
    pub private: bool,
    pub owner: AccountId,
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
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewMessage {
    pub room: RoomId,
    pub author: AccountId,
    pub body: String,
    /// A message in the same room this one replies to.
    pub reply_to: Option<MessageId>,
    pub created_at: Timestamp,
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
#[derive(Debug, Clone, PartialEq, Eq)]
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
    pub reply: Option<ReplyRecord>,
    pub reactions: Vec<ReactionCount>,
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

/// Request limits checked atomically with an insert, so concurrent requests cannot all pass a
/// check made before any of them is stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowLimit {
    /// Rows created at or after this count toward `max`.
    pub window_start: Timestamp,
    pub max: u32,
}

/// Persistence for chat. D1 in Workers, memory in tests.
/// Whose attempts at joining a window counts.
#[derive(Debug, Clone, Copy)]
pub enum AttemptsOf {
    /// Lookups by name, by the account.
    Account(AccountId),
    /// Password checks against the room, by anyone.
    Room(RoomId),
}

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
    /// Deletes the room with its members, messages and the mentions they left if `owner`
    /// created it; false otherwise.
    async fn delete_room(&self, room: RoomId, owner: AccountId) -> StoreResult<bool>;
    /// Adds the account to the room's members; joining twice changes nothing.
    async fn add_member(&self, room: RoomId, account: AccountId, now: Timestamp)
    -> StoreResult<()>;
    /// Atomically counts one lookup of a room by name by the account (joining, or creating a
    /// room whose name is taken). False once `limit` is reached.
    async fn reserve_join_attempt(
        &self,
        account: AccountId,
        now: Timestamp,
        limit: &WindowLimit,
    ) -> StoreResult<bool>;
    /// Atomically counts one password check against the private room, whoever makes it. False
    /// once `limit` is reached.
    async fn reserve_password_guess(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
        limit: &WindowLimit,
    ) -> StoreResult<bool>;
    /// The `limit.max`th newest attempt in the window, whose leaving it makes room for another.
    async fn join_attempt(
        &self,
        of: AttemptsOf,
        limit: &WindowLimit,
    ) -> StoreResult<Option<Timestamp>>;
    /// The author's messages since then, newest first, and whether each has this body.
    async fn recent_messages(
        &self,
        author: AccountId,
        since: Timestamp,
        body: &str,
    ) -> StoreResult<Vec<(Timestamp, bool)>>;
    /// Stores the message, at the room's next revision, unless its author reached `limit`, or
    /// `repeats` messages with the same body, in the limit's window;
    /// returns its id when stored. With it, in the same transaction, each account `mentions`
    /// names that can read the room, other than the author, gets a mention notification that
    /// copies the room's name, the author's name and picture and the excerpt.
    async fn insert_message_within(
        &self,
        message: &NewMessage,
        limit: &WindowLimit,
        repeats: Option<u32>,
        mentions: Option<&Mentions>,
    ) -> StoreResult<Option<MessageId>>;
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
    /// Replaces the text of `author`'s message and marks it edited, at the next revision.
    async fn edit_message(
        &self,
        room: RoomId,
        id: MessageId,
        author: AccountId,
        body: &str,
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
    /// Adds (`on`) or removes the account's reaction, at the next revision. False when the
    /// message is not in the room or was deleted. Adding twice changes nothing more.
    async fn set_reaction(
        &self,
        room: RoomId,
        id: MessageId,
        account: AccountId,
        reaction: Reaction,
        on: bool,
        now: Timestamp,
    ) -> StoreResult<bool>;
    /// Marks the account typing in the room until `until`. Renewing a mark that has not lapsed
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

#[derive(Debug, Clone)]
struct StoredMessage {
    id: MessageId,
    revision: Revision,
    message: NewMessage,
    edited_at: Option<Timestamp>,
    deleted_at: Option<Timestamp>,
}

#[derive(Debug, Clone, Copy)]
struct StoredReaction {
    message: MessageId,
    account: AccountId,
    reaction: Reaction,
}

/// A typing mark: who, in which room, since and until when.
#[derive(Debug, Clone, Copy)]
struct TypingMark {
    room: RoomId,
    account: AccountId,
    since: Timestamp,
    until: Timestamp,
}

/// A lookup by name (`room` absent) or a password check against a private room.
#[derive(Debug, Clone, Copy)]
struct JoinAttempt {
    account: AccountId,
    room: Option<RoomId>,
    at: Timestamp,
}

/// How often streams read what.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct ChatReads {
    /// The room's revision.
    pub activity: usize,
    /// Who is typing, with it.
    pub typing: usize,
}

#[derive(Debug, Default)]
struct MemoryChat {
    /// How far each simulated room was played.
    simulation: Vec<(RoomId, Timestamp)>,
    rooms: Vec<NewRoom>,
    members: Vec<(RoomId, AccountId)>,
    messages: Vec<StoredMessage>,
    /// In the order they were added.
    reactions: Vec<StoredReaction>,
    typing: Vec<TypingMark>,
    join_attempts: Vec<JoinAttempt>,
    /// How often streams read a room, and who types there.
    reads: ChatReads,
    unavailable: bool,
}

/// In-process store with the same semantics as the D1 adapter, for tests. It reads authors'
/// usernames and pictures from the accounts store, as the D1 adapter joins the accounts table,
/// and writes mentions into the shared notifications table.
#[derive(Debug)]
pub struct MemoryChatStore {
    state: Mutex<MemoryChat>,
    accounts: Arc<MemoryStore>,
    notifications: Arc<MemoryNotificationStore>,
}

impl MemoryChatStore {
    pub fn new(accounts: Arc<MemoryStore>, notifications: Arc<MemoryNotificationStore>) -> Self {
        Self {
            state: Mutex::default(),
            accounts,
            notifications,
        }
    }

    /// Makes every subsequent operation fail, to exercise storage outages.
    pub fn set_unavailable(&self, unavailable: bool) {
        self.lock().unavailable = unavailable;
    }

    /// How often streams read a room, and who types there, so far.
    pub fn reads(&self) -> ChatReads {
        self.lock().reads
    }

    pub fn join_attempt_count(&self) -> usize {
        self.lock().join_attempts.len()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, MemoryChat> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn available(&self) -> StoreResult<std::sync::MutexGuard<'_, MemoryChat>> {
        let state = self.lock();
        if state.unavailable {
            Err(StoreError)
        } else {
            Ok(state)
        }
    }
}

impl MemoryChat {
    fn record(room: &NewRoom) -> RoomRecord {
        RoomRecord {
            id: room.id,
            name: room.name.clone(),
            private: room.password.is_some(),
            owner: room.owner,
        }
    }

    fn visible(&self, room: &NewRoom, viewer: AccountId) -> bool {
        room.password.is_none() || room.owner == viewer || self.members.contains(&(room.id, viewer))
    }

    /// Stores a message at the room's next revision and returns its id.
    fn push(&mut self, message: NewMessage) -> MessageId {
        let id = self
            .messages
            .last()
            .map_or(MessageId::FIRST, |stored| stored.id.next());
        let revision = self.next_revision(message.room);
        self.messages.push(StoredMessage {
            id,
            revision,
            message,
            edited_at: None,
            deleted_at: None,
        });
        id
    }

    /// The room's latest revision, `Revision::FIRST` before its first message.
    fn revision(&self, room: RoomId) -> Revision {
        self.messages
            .iter()
            .filter(|stored| stored.message.room == room)
            .map(|stored| stored.revision)
            .max()
            .unwrap_or(Revision::FIRST)
    }

    /// The room's next revision.
    fn next_revision(&self, room: RoomId) -> Revision {
        self.revision(room).next()
    }

    /// The index of a message of the room that is not deleted.
    fn live(&self, room: RoomId, id: MessageId) -> Option<usize> {
        self.messages.iter().position(|stored| {
            stored.id == id && stored.message.room == room && stored.deleted_at.is_none()
        })
    }

    /// Gives each live reply to message `id` its own next revision, so streams send it again
    /// with what it now answers.
    fn touch_replies(&mut self, id: MessageId, max: usize) {
        let replies: Vec<usize> = (0..self.messages.len())
            .filter(|index| {
                let stored = &self.messages[*index];
                stored.message.reply_to == Some(id) && stored.deleted_at.is_none()
            })
            .rev()
            .take(max)
            .collect();
        for index in replies {
            self.touch(index);
        }
    }

    /// Gives the message at `index` the room's next revision.
    fn touch(&mut self, index: usize) {
        let revision = self.next_revision(self.messages[index].message.room);
        self.messages[index].revision = revision;
    }

    fn reactions(&self, message: MessageId, viewer: AccountId) -> Vec<ReactionCount> {
        let mut counts: Vec<ReactionCount> = Vec::new();
        for stored in self
            .reactions
            .iter()
            .filter(|stored| stored.message == message)
        {
            let mine = stored.account == viewer;
            match counts
                .iter_mut()
                .find(|count| count.reaction == stored.reaction)
            {
                Some(count) => {
                    count.count += 1;
                    count.mine |= mine;
                }
                None => counts.push(ReactionCount {
                    reaction: stored.reaction,
                    count: 1,
                    mine,
                }),
            }
        }
        counts
    }
}

impl MemoryChatStore {
    /// Notifies the people a new message mentions who can read its room, other than its author.
    /// Called with the chat locked, so the message and its mentions land together.
    fn notify(&self, state: &MemoryChat, message: MessageId, mentions: &Mentions) {
        let Some(stored) = state.messages.iter().find(|stored| stored.id == message) else {
            return;
        };
        let Some(room) = state
            .rooms
            .iter()
            .find(|room| room.id == stored.message.room)
        else {
            return;
        };
        let author = stored.message.author;
        let profile = self.accounts.account(author);
        for key in &mentions.keys {
            let Some(mentioned) = self.accounts.account_named(key) else {
                continue;
            };
            if mentioned.id == author || !state.visible(room, mentioned.id) {
                continue;
            }
            self.notifications.insert(
                mentioned.id,
                Notice::Mention(MentionNotice {
                    room: room.id,
                    room_name: room.name.clone(),
                    message,
                    author_name: author_name(
                        profile
                            .as_ref()
                            .and_then(|profile| profile.username.clone()),
                        &author,
                    ),
                    author_avatar: profile.as_ref().and_then(|profile| profile.avatar),
                    excerpt: mentions.excerpt.clone(),
                }),
                stored.message.created_at,
            );
        }
    }

    /// The message as `viewer` sees it, with its author and reply read from the accounts store.
    fn record(
        &self,
        state: &MemoryChat,
        stored: &StoredMessage,
        viewer: AccountId,
    ) -> MessageRecord {
        let author = self.accounts.account(stored.message.author);
        let reply = stored.message.reply_to.and_then(|id| {
            let parent = state.messages.iter().find(|parent| parent.id == id)?;
            let author = self.accounts.account(parent.message.author);
            Some(ReplyRecord {
                id,
                author: parent.message.author,
                author_name: author.as_ref().and_then(|author| author.username.clone()),
                author_avatar: author.and_then(|author| author.avatar),
                body: parent.message.body.clone(),
                deleted: parent.deleted_at.is_some(),
            })
        });
        MessageRecord {
            id: stored.id,
            revision: stored.revision,
            author: stored.message.author,
            author_name: author.as_ref().and_then(|author| author.username.clone()),
            author_avatar: author.and_then(|author| author.avatar),
            body: stored.message.body.clone(),
            created_at: stored.message.created_at,
            edited_at: stored.edited_at,
            deleted: stored.deleted_at.is_some(),
            reply,
            reactions: state.reactions(stored.id, viewer),
        }
    }
}

fn count(times: impl Iterator<Item = Timestamp>, since: Timestamp) -> u32 {
    u32::try_from(times.filter(|time| *time >= since).count()).unwrap_or(u32::MAX)
}

#[async_trait]
impl ChatStore for MemoryChatStore {
    async fn rooms(&self, viewer: AccountId, limit: u32) -> StoreResult<Vec<RoomRecord>> {
        let state = self.available()?;
        let mut rooms: Vec<RoomRecord> = state
            .rooms
            .iter()
            .filter(|room| state.visible(room, viewer))
            .map(MemoryChat::record)
            .collect();
        rooms.sort_by_key(|room| (!room.private, room.name.key()));
        rooms.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
        Ok(rooms)
    }

    async fn create_room(&self, room: &NewRoom, max_owned: u32) -> StoreResult<CreatedRoom> {
        let mut state = self.available()?;
        if state
            .rooms
            .iter()
            .any(|stored| stored.name.key() == room.name.key())
        {
            return Ok(CreatedRoom::NameTaken);
        }
        let owned = state
            .rooms
            .iter()
            .filter(|stored| stored.owner == room.owner)
            .count();
        if u32::try_from(owned).unwrap_or(u32::MAX) >= max_owned {
            return Ok(CreatedRoom::LimitReached);
        }
        state.rooms.push(room.clone());
        Ok(CreatedRoom::Created)
    }

    async fn room_named(&self, key: &str) -> StoreResult<Option<StoredRoom>> {
        let state = self.available()?;
        Ok(state
            .rooms
            .iter()
            .find(|room| room.name.key() == key)
            .map(|room| StoredRoom {
                room: MemoryChat::record(room),
                password: room.password.clone(),
            }))
    }

    async fn accessible_room(
        &self,
        room: RoomId,
        viewer: AccountId,
    ) -> StoreResult<Option<RoomRecord>> {
        let state = self.available()?;
        Ok(state
            .rooms
            .iter()
            .find(|stored| stored.id == room && state.visible(stored, viewer))
            .map(MemoryChat::record))
    }

    async fn delete_room(&self, room: RoomId, owner: AccountId) -> StoreResult<bool> {
        let mut state = self.available()?;
        let before = state.rooms.len();
        state
            .rooms
            .retain(|stored| stored.id != room || stored.owner != owner);
        if state.rooms.len() == before {
            return Ok(false);
        }
        state.members.retain(|(id, _)| *id != room);
        let gone: Vec<MessageId> = state
            .messages
            .iter()
            .filter(|stored| stored.message.room == room)
            .map(|stored| stored.id)
            .collect();
        state.messages.retain(|stored| stored.message.room != room);
        state
            .reactions
            .retain(|stored| !gone.contains(&stored.message));
        state.typing.retain(|mark| mark.room != room);
        self.notifications.delete_mentions(room, None);
        Ok(true)
    }

    async fn add_member(
        &self,
        room: RoomId,
        account: AccountId,
        _now: Timestamp,
    ) -> StoreResult<()> {
        let mut state = self.available()?;
        if !state.members.contains(&(room, account)) {
            state.members.push((room, account));
        }
        Ok(())
    }

    async fn reserve_join_attempt(
        &self,
        account: AccountId,
        now: Timestamp,
        limit: &WindowLimit,
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        let recent = count(
            state
                .join_attempts
                .iter()
                .filter(|attempt| attempt.account == account && attempt.room.is_none())
                .map(|attempt| attempt.at),
            limit.window_start,
        );
        if recent >= limit.max {
            return Ok(false);
        }
        state.join_attempts.push(JoinAttempt {
            account,
            room: None,
            at: now,
        });
        Ok(true)
    }

    async fn reserve_password_guess(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
        limit: &WindowLimit,
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        let recent = count(
            state
                .join_attempts
                .iter()
                .filter(|attempt| attempt.room == Some(room))
                .map(|attempt| attempt.at),
            limit.window_start,
        );
        if recent >= limit.max {
            return Ok(false);
        }
        state.join_attempts.push(JoinAttempt {
            account,
            room: Some(room),
            at: now,
        });
        Ok(true)
    }

    async fn join_attempt(
        &self,
        of: AttemptsOf,
        limit: &WindowLimit,
    ) -> StoreResult<Option<Timestamp>> {
        let state = self.available()?;
        let mut times: Vec<Timestamp> = state
            .join_attempts
            .iter()
            .filter(|attempt| match of {
                AttemptsOf::Account(account) => {
                    attempt.account == account && attempt.room.is_none()
                }
                AttemptsOf::Room(room) => attempt.room == Some(room),
            })
            .map(|attempt| attempt.at)
            .filter(|at| *at >= limit.window_start)
            .collect();
        times.sort_by(|a, b| b.cmp(a));
        Ok(times.get(limit.max.saturating_sub(1) as usize).copied())
    }

    async fn recent_messages(
        &self,
        author: AccountId,
        since: Timestamp,
        body: &str,
    ) -> StoreResult<Vec<(Timestamp, bool)>> {
        let state = self.available()?;
        Ok(state
            .messages
            .iter()
            .rev()
            .map(|stored| &stored.message)
            .filter(|message| message.author == author && message.created_at >= since)
            .map(|message| (message.created_at, message.body == body))
            .collect())
    }

    async fn insert_message_within(
        &self,
        message: &NewMessage,
        limit: &WindowLimit,
        repeats: Option<u32>,
        mentions: Option<&Mentions>,
    ) -> StoreResult<Option<MessageId>> {
        let mut state = self.available()?;
        let recent = count(
            state
                .messages
                .iter()
                .filter(|stored| stored.message.author == message.author)
                .map(|stored| stored.message.created_at),
            limit.window_start,
        );
        let same = state
            .messages
            .iter()
            .filter(|stored| {
                stored.message.author == message.author
                    && stored.message.body == message.body
                    && stored.message.created_at >= limit.window_start
            })
            .count();
        if recent >= limit.max || repeats.is_some_and(|max| same >= max as usize) {
            return Ok(None);
        }
        let id = state.push(message.clone());
        if let Some(mentions) = mentions {
            self.notify(&state, id, mentions);
        }
        Ok(Some(id))
    }

    async fn messages(
        &self,
        room: RoomId,
        viewer: AccountId,
        range: MessageRange,
        limit: u32,
    ) -> StoreResult<Vec<MessageRecord>> {
        let state = self.available()?;
        let limit = usize::try_from(limit).unwrap_or(usize::MAX);
        let in_room = state
            .messages
            .iter()
            .filter(|stored| stored.message.room == room);
        let live = |stored: &&StoredMessage| stored.deleted_at.is_none();
        let selected: Vec<&StoredMessage> = match range {
            MessageRange::Before(before) => in_room
                .rev()
                .filter(live)
                .filter(|stored| before.is_none_or(|before| stored.id < before))
                .take(limit)
                .collect(),
            MessageRange::Changed(after) => {
                let mut changed: Vec<&StoredMessage> =
                    in_room.filter(|stored| stored.revision > after).collect();
                changed.sort_by_key(|stored| stored.revision);
                changed.truncate(limit);
                changed
            }
            MessageRange::Since(since) => in_room
                .filter(live)
                .filter(|stored| stored.message.created_at >= since)
                .take(limit)
                .collect(),
        };
        Ok(selected
            .into_iter()
            .map(|stored| self.record(&state, stored, viewer))
            .collect())
    }

    async fn message(
        &self,
        room: RoomId,
        id: MessageId,
        viewer: AccountId,
    ) -> StoreResult<Option<MessageRecord>> {
        let state = self.available()?;
        Ok(state
            .live(room, id)
            .map(|index| self.record(&state, &state.messages[index], viewer)))
    }

    async fn edit_message(
        &self,
        room: RoomId,
        id: MessageId,
        author: AccountId,
        body: &str,
        now: Timestamp,
    ) -> StoreResult<MessageChange> {
        let mut state = self.available()?;
        let Some(index) = state.live(room, id) else {
            return Ok(MessageChange::NotFound);
        };
        if state.messages[index].message.author != author {
            return Ok(MessageChange::NotAuthor);
        }
        if state.messages[index].message.body == body {
            return Ok(MessageChange::Done);
        }
        state.messages[index].message.body = body.to_owned();
        state.messages[index].edited_at = Some(now);
        state.touch(index);
        state.touch_replies(id, super::MAX_TOUCHED_REPLIES as usize);
        Ok(MessageChange::Done)
    }

    async fn delete_message(
        &self,
        room: RoomId,
        id: MessageId,
        author: AccountId,
        now: Timestamp,
    ) -> StoreResult<MessageChange> {
        let mut state = self.available()?;
        let Some(index) = state.live(room, id) else {
            return Ok(MessageChange::NotFound);
        };
        if state.messages[index].message.author != author {
            return Ok(MessageChange::NotAuthor);
        }
        state.messages[index].message.body = String::new();
        state.messages[index].deleted_at = Some(now);
        state.touch(index);
        state.touch_replies(id, usize::MAX);
        state.reactions.retain(|stored| stored.message != id);
        self.notifications.delete_mentions(room, Some(id));
        Ok(MessageChange::Done)
    }

    async fn set_reaction(
        &self,
        room: RoomId,
        id: MessageId,
        account: AccountId,
        reaction: Reaction,
        on: bool,
        _now: Timestamp,
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        let Some(index) = state.live(room, id) else {
            return Ok(false);
        };
        let is_this = |stored: &StoredReaction| {
            stored.message == id && stored.account == account && stored.reaction == reaction
        };
        // Already so: nothing to store, and nothing to send to streams.
        if on == state.reactions.iter().any(is_this) {
            return Ok(true);
        }
        if !on {
            state.reactions.retain(|stored| !is_this(stored));
        } else {
            state.reactions.push(StoredReaction {
                message: id,
                account,
                reaction,
            });
        }
        state.touch(index);
        Ok(true)
    }

    async fn start_typing(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
        until: Timestamp,
    ) -> StoreResult<()> {
        let mut state = self.available()?;
        let current = state
            .typing
            .iter()
            .position(|mark| mark.room == room && mark.account == account);
        match current {
            Some(index) => {
                let mark = &mut state.typing[index];
                if mark.until <= now {
                    mark.since = now;
                }
                mark.until = until;
            }
            None => state.typing.push(TypingMark {
                room,
                account,
                since: now,
                until,
            }),
        }
        Ok(())
    }

    async fn stop_typing(&self, room: RoomId, account: AccountId) -> StoreResult<()> {
        self.available()?
            .typing
            .retain(|mark| mark.room != room || mark.account != account);
        Ok(())
    }

    async fn activity(
        &self,
        room: RoomId,
        viewer: AccountId,
        now: Timestamp,
        max_typing: Option<u32>,
    ) -> StoreResult<RoomActivity> {
        let mut state = self.available()?;
        state.reads.activity += 1;
        state.reads.typing += usize::from(max_typing.is_some());
        let revision = state.revision(room);
        let Some(max_typing) = max_typing else {
            return Ok(RoomActivity {
                revision,
                typists: None,
            });
        };
        let mut marks: Vec<&TypingMark> = state
            .typing
            .iter()
            .filter(|mark| mark.room == room && mark.account != viewer && mark.until > now)
            .collect();
        marks.sort_by_key(|mark| (mark.since, mark.account.to_string()));
        let typists = marks
            .into_iter()
            .take(usize::try_from(max_typing).unwrap_or(usize::MAX))
            .map(|mark| Typist {
                account: mark.account,
                name: self
                    .accounts
                    .account(mark.account)
                    .and_then(|account| account.username),
            })
            .collect();
        Ok(RoomActivity {
            revision,
            typists: Some(typists),
        })
    }

    async fn delete_stale(
        &self,
        join_attempts_before: Timestamp,
        now: Timestamp,
    ) -> StoreResult<()> {
        let mut state = self.available()?;
        state
            .join_attempts
            .retain(|attempt| attempt.at >= join_attempts_before);
        state.typing.retain(|mark| mark.until > now);
        Ok(())
    }
}

impl MemoryChat {
    /// The live message a simulated event points at.
    fn target(&self, room: RoomId, target: Target) -> Option<usize> {
        self.messages.iter().position(|stored| {
            stored.message.room == room
                && stored.deleted_at.is_none()
                && match target {
                    Target::Message(id) => stored.id == id,
                    Target::Said { author, at } => {
                        stored.message.author == author && stored.message.created_at == at
                    }
                }
        })
    }
}

#[async_trait]
impl SimulationStore for MemoryChatStore {
    async fn seed(
        &self,
        people: &[SeedPerson],
        rooms: &[SeedRoom],
        now: Timestamp,
    ) -> StoreResult<Seeded> {
        // Fails like every other operation while storage is down.
        drop(self.available()?);
        let mut seeded = Seeded::default();
        for person in people {
            let Some(email) = EmailAddress::parse(&person.email) else {
                continue;
            };
            if self
                .accounts
                .insert_simulated_account(person.id, &email, &person.username)
            {
                let avatar = self
                    .accounts
                    .account(person.id)
                    .and_then(|account| account.avatar);
                seeded.people.push((person.id, avatar));
            }
        }
        let mut state = self.available()?;
        for room in rooms {
            let owner_exists = seeded.people.iter().any(|(id, _)| *id == room.owner);
            let exists = state.rooms.iter().any(|stored| stored.id == room.id);
            let taken = state
                .rooms
                .iter()
                .any(|stored| stored.id != room.id && stored.name.key() == room.name.key());
            if !exists && owner_exists && !taken {
                state.rooms.push(NewRoom {
                    id: room.id,
                    name: room.name.clone(),
                    owner: room.owner,
                    password: None,
                    created_at: now,
                });
            }
            if state.rooms.iter().any(|stored| stored.id == room.id) {
                seeded.rooms.push(room.id);
            }
        }
        Ok(seeded)
    }

    async fn played_until(&self, room: RoomId) -> StoreResult<Option<Timestamp>> {
        Ok(self
            .available()?
            .simulation
            .iter()
            .find(|(id, _)| *id == room)
            .map(|(_, until)| *until))
    }

    async fn play(
        &self,
        room: RoomId,
        from: Option<Timestamp>,
        to: Timestamp,
        events: &[Event],
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        let current = state.simulation.iter().position(|(id, _)| *id == room);
        match (current, from) {
            (None, None) => state.simulation.push((room, to)),
            (Some(index), Some(from)) if state.simulation[index].1 == from => {
                state.simulation[index].1 = to;
            }
            _ => return Ok(false),
        }
        for event in events {
            match event {
                Event::Post {
                    author,
                    at,
                    body,
                    reply_to,
                } => {
                    if self.accounts.account(*author).is_none() {
                        continue;
                    }
                    let reply_to = reply_to
                        .and_then(|target| state.target(room, target))
                        .map(|index| state.messages[index].id);
                    let id = state.push(NewMessage {
                        room,
                        author: *author,
                        body: body.clone(),
                        reply_to,
                        created_at: *at,
                    });
                    if let Some(mentions) = Mentions::of(body) {
                        self.notify(&state, id, &mentions);
                    }
                }
                Event::Edit {
                    author,
                    said_at,
                    at,
                    body,
                } => {
                    let target = Target::Said {
                        author: *author,
                        at: *said_at,
                    };
                    if let Some(index) = state.target(room, target) {
                        state.messages[index].message.body.clone_from(body);
                        state.messages[index].edited_at = Some(*at);
                        state.touch(index);
                    }
                }
                Event::React {
                    target,
                    by,
                    reaction,
                    ..
                } => {
                    let Some(index) = state.target(room, *target) else {
                        continue;
                    };
                    if self.accounts.account(*by).is_none() {
                        continue;
                    }
                    let message = state.messages[index].id;
                    if !state.reactions.iter().any(|stored| {
                        stored.message == message
                            && stored.account == *by
                            && stored.reaction == *reaction
                    }) {
                        state.reactions.push(StoredReaction {
                            message,
                            account: *by,
                            reaction: *reaction,
                        });
                    }
                    state.touch(index);
                }
            }
        }
        Ok(true)
    }
}
