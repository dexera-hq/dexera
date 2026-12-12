//! The in-memory adapter of chat and moderation, for tests.

mod blocks;
mod moderation;
mod reports;

use std::sync::{Arc, Mutex};

use async_trait::async_trait;

use super::{MarketPing, Mentions, Reaction, author_name, store::*};
use crate::{
    auth::credentials::EmailAddress,
    clock::Timestamp,
    limits::{Admission, Window},
    mock::chat::{Event, SeedPerson, SeedRoom, Seeded, SimulationStore, Target},
    moderation::{PlatformRole, ShutOut, standing::Facts, store::Order},
    notifications::store::{MemoryNotificationStore, MentionNotice, Notice},
    store::{
        AccountId, AccountRecord, MemoryStore, MessageId, Revision, RoomId, StoreError, StoreResult,
    },
};

/// What a room holds about someone beyond membership.
#[derive(Debug, Clone, Default)]
struct Held {
    moderator: bool,
    timed_out: Option<(Timestamp, u8)>,
    shut_out: Option<(ShutOut, u8)>,
    left: bool,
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

#[derive(Debug, Default)]
struct MemoryChat {
    /// How far each simulated room was played.
    simulation: Vec<(RoomId, Timestamp)>,
    rooms: Vec<NewRoom>,
    members: Vec<(RoomId, AccountId)>,
    held: Vec<((RoomId, AccountId), Held)>,
    suspended: Vec<(AccountId, Timestamp, u8)>,
    audit: Vec<moderation::Logged>,
    /// The newest order done.
    last_order: Option<Order>,
    messages: Vec<StoredMessage>,
    /// In the order they were added.
    reactions: Vec<StoredReaction>,
    typing: Vec<TypingMark>,
    join_attempts: Vec<(JoinAttempt, Timestamp)>,
    /// How often streams read a room, and who types there.
    reads: ChatReads,
    /// Private rooms that ever were, for the log of deleted ones.
    private: Vec<RoomId>,
    reports: Vec<reports::StoredReport>,
    blocks: Vec<(AccountId, AccountId, Timestamp)>,
    /// Done between the next decision and its write.
    meanwhile: Option<Order>,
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

    /// Does `order` between the next decision and its write, as a concurrent request would.
    pub fn race(&self, order: Order) {
        self.lock().meanwhile = Some(order);
    }

    /// The newest order done.
    pub fn last_order(&self) -> Option<Order> {
        self.lock().last_order.clone()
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
            moderator: false,
            timed_out_until: None,
            left: false,
        }
    }

    /// The room with what it holds about the viewer.
    fn seen_by(&self, room: &NewRoom, viewer: AccountId) -> RoomRecord {
        let held = self.held(room.id, viewer);
        RoomRecord {
            moderator: held.moderator,
            timed_out_until: held.timed_out.map(|(until, _)| until),
            left: held.left,
            ..Self::record(room)
        }
    }

    fn visible(&self, room: &NewRoom, viewer: AccountId) -> bool {
        self.held(room.id, viewer).shut_out.is_none()
            && (room.password.is_none()
                || room.owner == viewer
                || self.members.contains(&(room.id, viewer)))
    }

    fn held(&self, room: RoomId, account: AccountId) -> Held {
        self.held
            .iter()
            .find(|(key, _)| *key == (room, account))
            .map(|(_, held)| held.clone())
            .unwrap_or_default()
    }

    fn held_mut(&mut self, room: RoomId, account: AccountId) -> &mut Held {
        let key = (room, account);
        let at = self.held.iter().position(|(stored, _)| *stored == key);
        let at = at.unwrap_or_else(|| {
            self.held.push((key, Held::default()));
            self.held.len() - 1
        });
        &mut self.held[at].1
    }

    fn facts(&self, account: &AccountRecord, room: Option<RoomId>) -> Facts {
        let suspended = self.suspended.iter().find(|(id, ..)| *id == account.id);
        let mut facts = Facts {
            staff: (account.role != PlatformRole::Member).then(|| account.role.as_str().to_owned()),
            suspended_until: suspended.map(|(_, until, _)| until.unix_ms()),
            suspended_rank: suspended.map(|(.., rank)| *rank),
            ..Facts::default()
        };
        let room = room.and_then(|id| self.rooms.iter().find(|room| room.id == id));
        if let Some(room) = room {
            let held = self.held(room.id, account.id);
            facts.private = Some(u8::from(room.password.is_some()));
            facts.owner = Some(u8::from(room.owner == account.id));
            facts.member = u8::from(self.members.contains(&(room.id, account.id)));
            facts.moderator = Some(u8::from(held.moderator));
            facts.timed_out_until = held.timed_out.map(|(until, _)| until.unix_ms());
            facts.timed_out_rank = held.timed_out.map(|(_, rank)| rank);
            facts.shut_out = held.shut_out.map(|(kind, _)| kind.as_str().to_owned());
            facts.shut_out_rank = held.shut_out.map(|(_, rank)| rank);
        }
        facts
    }

    /// Deletes a live message with what hangs on it.
    fn unsay(&mut self, index: usize, now: Timestamp) {
        let id = self.messages[index].id;
        self.messages[index].message.body = String::new();
        self.messages[index].message.pings.clear();
        self.messages[index].deleted_at = Some(now);
        self.touch(index);
        self.touch_replies(id, usize::MAX);
        self.reactions.retain(|stored| stored.message != id);
    }

    /// Leaves a marker for the room's streams: by the account it is about, or answering the
    /// message it is about.
    fn mark(
        &mut self,
        marker: Marker,
        room: RoomId,
        author: AccountId,
        reply_to: Option<MessageId>,
        now: Timestamp,
    ) {
        self.push(NewMessage {
            room,
            author,
            body: marker.body().to_owned(),
            reply_to,
            created_at: Timestamp::from_unix_ms(0),
            pings: Vec::new(),
        });
        if let Some(stored) = self.messages.last_mut() {
            stored.deleted_at = Some(now);
        }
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
            if mentioned.id == author
                || !state.visible(room, mentioned.id)
                || state.held(room.id, mentioned.id).left
                || state.blocks(mentioned.id, author)
            {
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
                blocked: state.blocks(viewer, parent.message.author),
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
            marker: Marker::of(
                &stored.message.body,
                stored.message.created_at,
                stored.deleted_at.is_some(),
            ),
            blocked: state.blocks(viewer, stored.message.author),
            reported: self.reported(state, stored),
            reply,
            reactions: state.reactions(stored.id, viewer),
            pings: stored.message.pings.clone(),
        }
    }
}

#[async_trait]
impl ChatStore for MemoryChatStore {
    async fn rooms(&self, viewer: AccountId, limit: u32) -> StoreResult<Vec<RoomRecord>> {
        let state = self.available()?;
        let mut rooms: Vec<RoomRecord> = state
            .rooms
            .iter()
            .filter(|room| state.visible(room, viewer))
            .map(|room| state.seen_by(room, viewer))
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
        if state.is_suspended(room.owner, room.created_at) {
            return Ok(CreatedRoom::Suspended);
        }
        let owned = state
            .rooms
            .iter()
            .filter(|stored| stored.owner == room.owner)
            .count();
        if u32::try_from(owned).unwrap_or(u32::MAX) >= max_owned {
            return Ok(CreatedRoom::LimitReached);
        }
        if room.password.is_some() {
            state.private.push(room.id);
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
            .map(|room| state.seen_by(room, viewer)))
    }

    async fn add_member(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        if state.held(room, account).shut_out.is_some() || state.is_suspended(account, now) {
            return Ok(false);
        }
        if !state.members.contains(&(room, account)) {
            state.members.push((room, account));
        }
        Ok(true)
    }

    async fn admit_join(&self, attempt: JoinAttempt, window: Window) -> StoreResult<Admission> {
        let mut state = self.available()?;
        let made = state
            .join_attempts
            .iter()
            .filter(|(stored, _)| match (attempt, stored) {
                (JoinAttempt::Lookup(account), JoinAttempt::Lookup(by)) => account == *by,
                (JoinAttempt::Guess { room, .. }, JoinAttempt::Guess { room: at, .. }) => {
                    room == *at
                }
                _ => false,
            });
        if let Some(full) = window.of(made.map(|(_, at)| *at)) {
            return Ok(Admission::Refused(full));
        }
        state.join_attempts.push((attempt, window.now));
        Ok(Admission::Admitted(()))
    }

    async fn insert_message_within(
        &self,
        message: &NewMessage,
        limits: &MessageLimits,
        mentions: Option<&Mentions>,
    ) -> StoreResult<Posted> {
        let mut state = self.available()?;
        if let Some(bar) = self.bar(&state, message.room, message.author, message.created_at) {
            return Ok(Posted::Barred(bar));
        }
        let times = |same: bool| {
            state
                .messages
                .iter()
                .map(|stored| &stored.message)
                .filter(move |stored| {
                    stored.author == message.author && (!same || stored.body == message.body)
                })
                .map(|stored| stored.created_at)
        };
        let repeated = limits.repeated.and_then(|window| window.of(times(true)));
        if let Some(full) = repeated.or_else(|| limits.sent.of(times(false))) {
            return Ok(Posted::Decided(Admission::Refused(full)));
        }
        let id = state.push(message.clone());
        if let Some(mentions) = mentions {
            self.notify(&state, id, mentions);
        }
        Ok(Posted::Decided(Admission::Admitted(id)))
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
        pings: &[MarketPing],
        now: Timestamp,
    ) -> StoreResult<MessageChange> {
        let mut state = self.available()?;
        let Some(index) = state.live(room, id) else {
            return Ok(MessageChange::NotFound);
        };
        if state.messages[index].message.author != author {
            return Ok(MessageChange::NotAuthor);
        }
        if let Some(bar) = self.bar(&state, room, author, now) {
            return Ok(MessageChange::Barred(bar));
        }
        if state.messages[index].message.body == body
            && state.messages[index].message.pings == pings
        {
            return Ok(MessageChange::Done);
        }
        state.messages[index].message.body = body.to_owned();
        state.messages[index].message.pings = pings.to_vec();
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
        state.unsay(index, now);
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
        now: Timestamp,
    ) -> StoreResult<MessageChange> {
        let mut state = self.available()?;
        let Some(index) = state.live(room, id) else {
            return Ok(MessageChange::NotFound);
        };
        if let Some(bar) = self.bar(&state, room, account, now) {
            return Ok(MessageChange::Barred(bar));
        }
        let is_this = |stored: &StoredReaction| {
            stored.message == id && stored.account == account && stored.reaction == reaction
        };
        // Already so: nothing to store, and nothing to send to streams.
        if on == state.reactions.iter().any(is_this) {
            return Ok(MessageChange::Done);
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
        Ok(MessageChange::Done)
    }

    async fn start_typing(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
        until: Timestamp,
    ) -> StoreResult<()> {
        let mut state = self.available()?;
        if self.bar(&state, room, account, now).is_some() {
            return Ok(());
        }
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
            .filter(|mark| {
                mark.room == room
                    && mark.account != viewer
                    && mark.until > now
                    && !state.blocks(viewer, mark.account)
            })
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
            .retain(|(_, at)| *at >= join_attempts_before);
        state.typing.retain(|mark| mark.until > now);
        Ok(())
    }
}

impl MemoryChat {
    fn is_suspended(&self, account: AccountId, now: Timestamp) -> bool {
        self.suspended
            .iter()
            .any(|(id, until, _)| *id == account && *until > now)
    }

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
                    if self.bar(&state, room, *author, to).is_some() {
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
                        pings: Vec::new(),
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
