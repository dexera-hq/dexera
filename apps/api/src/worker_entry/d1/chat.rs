//! Chat rooms, members, messages and typing marks in D1.

use async_trait::async_trait;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;

use super::{D1Store, avatar, counted, failed, number, optional_text, refusal, text, time};
use crate::{
    auth::credentials::{RoomPasswordDigest, Username},
    chat::{
        self, MarketPing, Mentions, Reaction, RoomName, author_name,
        store::{
            ChatStore, CreatedRoom, JoinAttempt, Marker, MessageChange, MessageLimits,
            MessageRange, MessageRecord, NewMessage, NewRoom, Posted, ReactionCount, ReplyRecord,
            RoomActivity, RoomRecord, StoredRoom, Typist,
        },
    },
    clock::Timestamp,
    limits::{Admission, Window},
    moderation::{
        self,
        report_sql::context_ids,
        standing::{Bar, Rank},
        store::ModerationStore,
    },
    notifications::store::NotificationKind,
    sql::{self, message_query},
    store::{AccountId, MessageId, Revision, RoomId, StoreError, StoreResult},
};

#[derive(Deserialize)]
struct RoomRow {
    id: String,
    name: String,
    owner_id: String,
    password_digest: Option<String>,
    /// What the room holds about the viewer, when it was read for one.
    #[serde(default)]
    moderator: Option<u8>,
    #[serde(default)]
    timed_out_until: Option<i64>,
    #[serde(default)]
    left_at: Option<i64>,
}

impl RoomRow {
    fn into_stored(self) -> StoreResult<StoredRoom> {
        Ok(StoredRoom {
            room: RoomRecord {
                id: RoomId::from_stored(&self.id)?,
                name: RoomName::from_stored(self.name),
                private: self.password_digest.is_some(),
                owner: AccountId::from_stored(&self.owner_id)?,
                moderator: self.moderator == Some(1),
                timed_out_until: self.timed_out_until.map(Timestamp::from_unix_ms),
                left: self.left_at.is_some(),
            },
            password: self.password_digest.map(RoomPasswordDigest::from_stored),
        })
    }
}

#[derive(Deserialize)]
struct IdRow {
    id: i64,
}

#[derive(Deserialize)]
struct MessageRow {
    id: i64,
    revision: i64,
    author_id: String,
    author_name: Option<String>,
    author_avatar: Option<String>,
    body: String,
    pings: Option<String>,
    created_at: i64,
    edited_at: Option<i64>,
    deleted_at: Option<i64>,
    reply_id: Option<i64>,
    reply_author_id: Option<String>,
    reply_author_name: Option<String>,
    reply_author_avatar: Option<String>,
    reply_body: Option<String>,
    reply_deleted_at: Option<i64>,
    /// JSON: `[[reaction, count, mine], ...]` in the order the kinds were first added.
    reactions: Option<String>,
    blocked: u8,
    reply_blocked: u8,
    reported: Option<u8>,
}

impl MessageRow {
    fn into_record(self) -> StoreResult<MessageRecord> {
        let reply = match (self.reply_id, self.reply_author_id) {
            (Some(id), Some(author)) => Some(ReplyRecord {
                id: MessageId::from_stored(id)?,
                author: AccountId::from_stored(&author)?,
                author_name: self.reply_author_name.map(Username::from_stored),
                author_avatar: avatar(self.reply_author_avatar)?,
                body: self.reply_body.unwrap_or_default(),
                deleted: self.reply_deleted_at.is_some(),
                blocked: self.reply_blocked == 1,
            }),
            _ => None,
        };
        let reactions: Vec<(String, u32, i64)> = match self.reactions.as_deref() {
            Some(json) => serde_json::from_str(json).map_err(|_| {
                tracing::error!(operation = "chat_reactions", "d1_unreadable");
                StoreError
            })?,
            None => Vec::new(),
        };
        let pings: Vec<MarketPing> = match self.pings.as_deref() {
            Some(json) => serde_json::from_str(json).map_err(|_| {
                tracing::error!(operation = "chat_pings", "d1_unreadable");
                StoreError
            })?,
            None => Vec::new(),
        };
        let created_at = Timestamp::from_unix_ms(self.created_at);
        let marker = Marker::of(&self.body, created_at, self.deleted_at.is_some());
        Ok(MessageRecord {
            marker,
            blocked: self.blocked == 1,
            reported: self.reported.map(Rank::from_stored),
            id: MessageId::from_stored(self.id)?,
            revision: Revision::from_stored(self.revision)?,
            author: AccountId::from_stored(&self.author_id)?,
            author_name: self.author_name.map(Username::from_stored),
            author_avatar: avatar(self.author_avatar)?,
            body: self.body,
            created_at,
            edited_at: self.edited_at.map(Timestamp::from_unix_ms),
            deleted: self.deleted_at.is_some(),
            reply,
            // Kinds this version does not know are left out.
            reactions: reactions
                .into_iter()
                .filter_map(|(name, count, mine)| {
                    Some(ReactionCount {
                        reaction: Reaction::parse(&name)?,
                        count,
                        mine: mine != 0,
                    })
                })
                .collect(),
            pings,
        })
    }
}

#[derive(Deserialize)]
struct AuthorRow {
    author_id: String,
}

#[derive(Deserialize)]
struct TypistRow {
    account_id: String,
    username: Option<String>,
    since_at: i64,
}

#[derive(Deserialize)]
struct RevisionRow {
    revision: i64,
}

/// Columns of a room as `RoomRow` reads them; the private flag comes from the digest.
macro_rules! room_columns {
    () => {
        "id, name, owner_id, password_digest"
    };
}

/// The room's (`?1`) next revision, for a statement that adds or changes a message.
macro_rules! next_revision {
    () => {
        "(SELECT COALESCE(MAX(revision), 0) + 1 FROM chat_messages WHERE room_id = ?1)"
    };
}
pub(super) use next_revision;

/// After `?3`'s message `?2` was edited or deleted at `?5`, gives its newest `?4` replies (all of
/// them when negative) new revisions after the room's latest, so streams send them again with what
/// they now answer. An edit that changed nothing touches none.
const TOUCH_REPLIES: &str = "UPDATE chat_messages SET revision = \
       (SELECT MAX(revision) FROM chat_messages WHERE room_id = ?1) + reply.position \
     FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS position FROM ( \
         SELECT id FROM chat_messages \
         WHERE room_id = ?1 AND id > ?2 AND reply_to = ?2 AND deleted_at IS NULL \
         ORDER BY id DESC LIMIT ?4)) AS reply \
     WHERE chat_messages.id = reply.id \
       AND EXISTS (SELECT 1 FROM chat_messages AS parent \
                   WHERE parent.id = ?2 AND parent.author_id = ?3 \
                     AND (parent.edited_at = ?5 OR parent.deleted_at = ?5))";

/// Notifies the people a new message mentions. The message is the newest live one in room `?1`
/// by `?3` at `?4` with body `?5`, inserted just before in the same batch. Should that insert be
/// refused, the newest match is an identical earlier post, and a message that already has
/// mentions gets none again, so nothing is stored twice. Each account whose username key is in
/// the JSON array `?6`, other than the author, that can read the room (it is public, or they own
/// or joined it) gets a notification copying the room's name, the author's name (`?8` without a
/// username) and picture, and the excerpt `?7`, tagged with the mention kind `?9`. A simulated
/// post passes its claim as `?2` and lands only with it.
pub(super) const NOTIFY_MENTIONS: &str = "INSERT INTO notifications \
       (owner_id, kind, room_id, message_id, author_name, author_avatar, room_name, excerpt, \
        created_at) \
     SELECT mentioned.id, ?9, m.room_id, m.id, COALESCE(author.username, ?8), \
       author.avatar_id, r.name, ?7, m.created_at \
     FROM (SELECT id, room_id, author_id, created_at FROM chat_messages \
           WHERE room_id = ?1 AND author_id = ?3 AND created_at = ?4 AND body = ?5 \
             AND deleted_at IS NULL \
           ORDER BY id DESC LIMIT 1) AS m \
     JOIN chat_rooms AS r ON r.id = m.room_id \
     LEFT JOIN accounts AS author ON author.id = m.author_id \
     JOIN accounts AS mentioned ON mentioned.username_key IN (SELECT value FROM json_each(?6)) \
     WHERE mentioned.id != m.author_id \
       AND (r.password_digest IS NULL OR r.owner_id = mentioned.id OR EXISTS ( \
         SELECT 1 FROM chat_members \
         WHERE chat_members.room_id = r.id AND chat_members.account_id = mentioned.id)) \
       AND NOT EXISTS (SELECT 1 FROM chat_standings AS s \
         WHERE s.room_id = r.id AND s.account_id = mentioned.id \
           AND (s.shut_out IS NOT NULL OR s.left_at IS NOT NULL)) \
       AND NOT EXISTS (SELECT 1 FROM chat_blocks AS b \
         WHERE b.owner_id = mentioned.id AND b.blocked_id = m.author_id) \
       AND NOT EXISTS (SELECT 1 FROM notifications WHERE message_id = m.id) \
       AND (?2 IS NULL OR EXISTS ( \
         SELECT 1 FROM chat_simulation WHERE room_id = ?1 AND claim = ?2))";

/// Encodes market pings for storage: NULL when none, JSON otherwise.
fn encode_pings(pings: &[MarketPing]) -> StoreResult<JsValue> {
    if pings.is_empty() {
        return Ok(JsValue::NULL);
    }
    serde_json::to_string(pings)
        .map(|json| text(&json))
        .map_err(|_| {
            tracing::error!(operation = "chat_pings_encode", "d1_unreadable");
            StoreError
        })
}

/// The values `NOTIFY_MENTIONS` binds for a message by `author` in `room` at `at`.
pub(super) fn mention_values(
    room: &JsValue,
    claim: &JsValue,
    author: AccountId,
    at: Timestamp,
    body: &str,
    mentions: &Mentions,
) -> Vec<JsValue> {
    vec![
        room.clone(),
        claim.clone(),
        text(&author.to_string()),
        time(at),
        text(body),
        text(&serde_json::Value::from(mentions.keys.clone()).to_string()),
        text(&mentions.excerpt),
        text(author_name(None, &author).as_str()),
        text(NotificationKind::Mention.as_str()),
    ]
}

impl D1Store {
    /// Why an author's change to message `id` changed nothing.
    async fn unchanged(
        &self,
        room: &JsValue,
        id: MessageId,
        author: AccountId,
    ) -> StoreResult<MessageChange> {
        let row = self
            .first::<AuthorRow>(
                "chat_message_author",
                "SELECT author_id FROM chat_messages \
                 WHERE room_id = ?1 AND id = ?2 AND deleted_at IS NULL",
                vec![room.clone(), number(id)],
            )
            .await?;
        Ok(match row {
            None => MessageChange::NotFound,
            // An edit to the same text, or by someone who may not speak there.
            Some(row) if row.author_id == author.to_string() => MessageChange::Done,
            Some(_) => MessageChange::NotAuthor,
        })
    }

    /// A reported message with up to `around` on each side, oldest first, without deleted ones.
    pub(super) async fn messages_around(
        &self,
        room: RoomId,
        message: MessageId,
        viewer: AccountId,
        around: u32,
    ) -> StoreResult<Vec<MessageRecord>> {
        let rows: Vec<MessageRow> = self
            .all(
                "chat_messages_around",
                concat!(
                    message_query!(),
                    "AND m.id IN (",
                    context_ids!(),
                    ") ORDER BY m.id"
                ),
                vec![
                    text(&room.to_string()),
                    text(&viewer.to_string()),
                    number(message),
                    JsValue::from(around),
                ],
            )
            .await?;
        rows.into_iter().map(MessageRow::into_record).collect()
    }

    /// Why the account may not speak in the room at `now`.
    async fn bar(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
    ) -> StoreResult<Option<Bar>> {
        let (standing, _) = self.standings(account, account, Some(room)).await?;
        Ok(standing.map_or(Some(Bar::Outside), |standing| standing.bar(now)))
    }
}

#[async_trait]
impl ChatStore for D1Store {
    async fn rooms(&self, viewer: AccountId, limit: u32) -> StoreResult<Vec<RoomRecord>> {
        let rows: Vec<RoomRow> = self
            .all(
                "chat_rooms",
                "SELECT r.id AS id, r.name AS name, r.owner_id AS owner_id, \
                   r.password_digest AS password_digest, s.moderator AS moderator, \
                   s.timed_out_until AS timed_out_until, s.left_at AS left_at \
                 FROM chat_rooms AS r \
                 LEFT JOIN chat_standings AS s ON s.room_id = r.id AND s.account_id = ?1 \
                 WHERE s.shut_out IS NULL AND (r.password_digest IS NULL OR r.owner_id = ?1 \
                   OR EXISTS (SELECT 1 FROM chat_members \
                     WHERE chat_members.room_id = r.id AND chat_members.account_id = ?1)) \
                 ORDER BY r.password_digest IS NULL, r.name_key LIMIT ?2",
                vec![text(&viewer.to_string()), JsValue::from(limit)],
            )
            .await?;
        rows.into_iter()
            .map(|row| row.into_stored().map(|stored| stored.room))
            .collect()
    }

    async fn create_room(&self, room: &NewRoom, max_owned: u32) -> StoreResult<CreatedRoom> {
        // One statement, so the name and ownership checks and the insert are atomic in D1.
        let created = self
            .changes(
                "create_chat_room",
                "INSERT INTO chat_rooms \
                   (id, name, name_key, owner_id, password_digest, created_at) \
                 SELECT ?1, ?2, ?3, ?4, ?5, ?6 \
                 WHERE (SELECT COUNT(*) FROM chat_rooms WHERE owner_id = ?4) < ?7 \
                   AND NOT EXISTS (SELECT 1 FROM accounts \
                     WHERE id = ?4 AND chat_suspended_until > ?6) \
                 ON CONFLICT(name_key) DO NOTHING",
                vec![
                    text(&room.id.to_string()),
                    text(room.name.as_str()),
                    text(&room.name.key()),
                    text(&room.owner.to_string()),
                    optional_text(room.password.as_ref().map(RoomPasswordDigest::as_str)),
                    time(room.created_at),
                    JsValue::from(max_owned),
                ],
            )
            .await?;
        if created == 1 {
            return Ok(CreatedRoom::Created);
        }
        Ok(if self.room_named(&room.name.key()).await?.is_some() {
            CreatedRoom::NameTaken
        } else if self
            .standings(room.owner, room.owner, None)
            .await?
            .0
            .is_some_and(|owner| owner.suspended_until(room.created_at).is_some())
        {
            CreatedRoom::Suspended
        } else {
            CreatedRoom::LimitReached
        })
    }

    async fn room_named(&self, key: &str) -> StoreResult<Option<StoredRoom>> {
        self.first::<RoomRow>(
            "chat_room_named",
            concat!(
                "SELECT ",
                room_columns!(),
                " FROM chat_rooms WHERE name_key = ?1"
            ),
            vec![text(key)],
        )
        .await?
        .map(RoomRow::into_stored)
        .transpose()
    }

    async fn accessible_room(
        &self,
        room: RoomId,
        viewer: AccountId,
    ) -> StoreResult<Option<RoomRecord>> {
        self.first::<RoomRow>(
            "chat_accessible_room",
            moderation::sql::ACCESSIBLE_ROOM,
            vec![text(&room.to_string()), text(&viewer.to_string())],
        )
        .await?
        .map(|row| row.into_stored().map(|stored| stored.room))
        .transpose()
    }

    async fn add_member(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
    ) -> StoreResult<bool> {
        self.changes(
            "add_chat_member",
            moderation::sql::JOIN,
            vec![
                text(&room.to_string()),
                text(&account.to_string()),
                time(now),
            ],
        )
        .await
        .map(|changes| changes > 0)
    }

    async fn admit_join(&self, attempt: JoinAttempt, window: Window) -> StoreResult<Admission> {
        let (account, room) = match attempt {
            JoinAttempt::Lookup(account) => (text(&account.to_string()), None),
            JoinAttempt::Guess { room, by } => {
                (text(&by.to_string()), Some(text(&room.to_string())))
            }
        };
        let (insert, count, counted) = match room.clone() {
            None => (
                "INSERT INTO chat_join_attempts (account_id, room_id, created_at) \
                 SELECT ?1, ?2, ?3 \
                 WHERE (SELECT COUNT(*) FROM chat_join_attempts \
                        WHERE account_id = ?1 AND room_id IS NULL AND created_at >= ?4) < ?5",
                counted!("chat_join_attempts", "account_id = ?3 AND room_id IS NULL"),
                account.clone(),
            ),
            Some(room) => (
                "INSERT INTO chat_join_attempts (account_id, room_id, created_at) \
                 SELECT ?1, ?2, ?3 \
                 WHERE (SELECT COUNT(*) FROM chat_join_attempts \
                        WHERE room_id = ?2 AND created_at >= ?4) < ?5",
                counted!("chat_join_attempts", "room_id = ?3"),
                room,
            ),
        };
        let values = vec![
            account,
            room.unwrap_or(JsValue::NULL),
            time(window.now),
            time(window.since()),
            JsValue::from(window.max()),
        ];
        if self.changes("admit_chat_join", insert, values).await? == 1 {
            return Ok(Admission::Admitted(()));
        }
        let full = self.full(&window, count, vec![counted]).await?;
        Ok(refusal([full], &window))
    }

    async fn insert_message_within(
        &self,
        message: &NewMessage,
        limits: &MessageLimits,
        mentions: Option<&Mentions>,
    ) -> StoreResult<Posted> {
        let room = text(&message.room.to_string());
        let author = text(&message.author.to_string());
        // Without a limit on repeats, its window is the other's and `?9` is null, which refuses
        // nothing.
        let repeated = limits.repeated.unwrap_or(limits.sent);
        let pings = encode_pings(&message.pings)?;
        let mut statements = vec![(
            concat!(
                "INSERT INTO chat_messages \
                   (room_id, author_id, body, reply_to, created_at, revision, pings) \
                 SELECT ?1, ?2, ?3, ?4, ?5, ",
                next_revision!(),
                ", ?10",
                // One read of the author's window answers both limits.
                " WHERE NOT EXISTS (SELECT 1 FROM ( \
                   SELECT SUM(created_at >= ?6) AS sent, \
                     SUM(created_at >= ?8 AND body = ?3) AS same FROM chat_messages \
                   WHERE author_id = ?2 AND created_at >= MIN(?6, ?8)) \
                   WHERE sent >= ?7 OR same >= ?9) AND ",
                moderation::sql::may_speak!("?2", "?1", "?5"),
                " RETURNING id"
            ),
            vec![
                room.clone(),
                author.clone(),
                text(&message.body),
                message.reply_to.map_or(JsValue::NULL, number),
                time(message.created_at),
                time(limits.sent.since()),
                JsValue::from(limits.sent.max()),
                time(repeated.since()),
                limits
                    .repeated
                    .map_or(JsValue::NULL, |window| JsValue::from(window.max())),
                pings,
            ],
        )];
        // One transaction: the mentions are stored only with the message.
        if let Some(mentions) = mentions {
            statements.push((
                NOTIFY_MENTIONS,
                mention_values(
                    &room,
                    &JsValue::NULL,
                    message.author,
                    message.created_at,
                    &message.body,
                    mentions,
                ),
            ));
        }
        let results = self.batch("insert_chat_message", statements).await?;
        let stored = results
            .first()
            .ok_or(StoreError)?
            .results::<IdRow>()
            .map_err(failed("insert_chat_message"))?;
        if let Some(row) = stored.first() {
            return MessageId::from_stored(row.id)
                .map(|id| Posted::Decided(Admission::Admitted(id)));
        }
        if let Some(bar) = self
            .bar(message.room, message.author, message.created_at)
            .await?
        {
            return Ok(Posted::Barred(bar));
        }
        // A repeat is refused as one even when the other limit is full too.
        if let Some(window) = &limits.repeated {
            let same = counted!("chat_messages", "author_id = ?3 AND body = ?4");
            let values = vec![author.clone(), text(&message.body)];
            if let Some(full) = self.full(window, same, values).await? {
                return Ok(Posted::Decided(Admission::Refused(full)));
            }
        }
        let sent = counted!("chat_messages", "author_id = ?3");
        let full = self.full(&limits.sent, sent, vec![author]).await?;
        Ok(Posted::Decided(refusal([full], &limits.sent)))
    }

    async fn messages(
        &self,
        room: RoomId,
        viewer: AccountId,
        range: MessageRange,
        limit: u32,
    ) -> StoreResult<Vec<MessageRecord>> {
        let room = text(&room.to_string());
        let viewer = text(&viewer.to_string());
        let limit = JsValue::from(limit);
        let rows: Vec<MessageRow> = match range {
            MessageRange::Before(before) => {
                self.all(
                    "chat_messages_before",
                    concat!(
                        message_query!(),
                        "AND m.deleted_at IS NULL AND (?3 IS NULL OR m.id < ?3) \
                         ORDER BY m.id DESC LIMIT ?4"
                    ),
                    vec![room, viewer, before.map_or(JsValue::NULL, number), limit],
                )
                .await?
            }
            MessageRange::Changed(after) => {
                self.all(
                    "chat_messages_changed",
                    sql::CHANGED_MESSAGES,
                    vec![room, viewer, number(after), limit],
                )
                .await?
            }
            MessageRange::Since(since) => {
                self.all(
                    "chat_messages_since",
                    concat!(
                        message_query!(),
                        "AND m.deleted_at IS NULL AND m.created_at >= ?3 ORDER BY m.id LIMIT ?4"
                    ),
                    vec![room, viewer, time(since), limit],
                )
                .await?
            }
        };
        rows.into_iter().map(MessageRow::into_record).collect()
    }

    async fn message(
        &self,
        room: RoomId,
        id: MessageId,
        viewer: AccountId,
    ) -> StoreResult<Option<MessageRecord>> {
        self.first::<MessageRow>(
            "chat_message",
            concat!(message_query!(), "AND m.id = ?3 AND m.deleted_at IS NULL"),
            vec![
                text(&room.to_string()),
                text(&viewer.to_string()),
                number(id),
            ],
        )
        .await?
        .map(MessageRow::into_record)
        .transpose()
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
        let room_id = room;
        let room = text(&room.to_string());
        let author_value = text(&author.to_string());
        let pings = encode_pings(pings)?;
        let results = self
            .batch(
                "edit_chat_message",
                vec![
                    (
                        concat!(
                            "UPDATE chat_messages SET body = ?4, pings = ?6, edited_at = ?5, revision = ",
                            next_revision!(),
                            " WHERE room_id = ?1 AND id = ?2 AND author_id = ?3 \
                             AND deleted_at IS NULL AND (body <> ?4 OR pings IS NOT ?6) AND ",
                            moderation::sql::may_speak!("?3", "?1", "?5")
                        ),
                        vec![
                            room.clone(),
                            number(id),
                            author_value.clone(),
                            text(body),
                            time(now),
                            pings,
                        ],
                    ),
                    (
                        TOUCH_REPLIES,
                        vec![
                            room.clone(),
                            number(id),
                            author_value,
                            JsValue::from(chat::MAX_TOUCHED_REPLIES),
                            time(now),
                        ],
                    ),
                ],
            )
            .await?;
        if Self::changed(&results, 0, "edit_chat_message")? == 1 {
            return Ok(MessageChange::Done);
        }
        let unchanged = self.unchanged(&room, id, author).await?;
        if unchanged == MessageChange::Done
            && let Some(bar) = self.bar(room_id, author, now).await?
        {
            return Ok(MessageChange::Barred(bar));
        }
        Ok(unchanged)
    }

    async fn delete_message(
        &self,
        room: RoomId,
        id: MessageId,
        author: AccountId,
        now: Timestamp,
    ) -> StoreResult<MessageChange> {
        let room = text(&room.to_string());
        // One transaction: the reactions and mentions go only with the message they belong to.
        let results = self
            .batch(
                "delete_chat_message",
                vec![
                    (
                        concat!(
                            "UPDATE chat_messages SET body = '', pings = NULL, deleted_at = ?4, revision = ",
                            next_revision!(),
                            " WHERE room_id = ?1 AND id = ?2 AND author_id = ?3 \
                             AND deleted_at IS NULL"
                        ),
                        vec![
                            room.clone(),
                            number(id),
                            text(&author.to_string()),
                            time(now),
                        ],
                    ),
                    (
                        "DELETE FROM chat_reactions WHERE message_id = ?1 AND EXISTS ( \
                           SELECT 1 FROM chat_messages \
                           WHERE id = ?1 AND deleted_at IS NOT NULL)",
                        vec![number(id)],
                    ),
                    (
                        "DELETE FROM notifications WHERE message_id = ?1 AND EXISTS ( \
                           SELECT 1 FROM chat_messages \
                           WHERE id = ?1 AND deleted_at IS NOT NULL)",
                        vec![number(id)],
                    ),
                    (
                        TOUCH_REPLIES,
                        vec![
                            room.clone(),
                            number(id),
                            text(&author.to_string()),
                            // A deletion happens once, and what it removed must go everywhere.
                            JsValue::from(-1),
                            time(now),
                        ],
                    ),
                ],
            )
            .await?;
        if Self::changed(&results, 0, "delete_chat_message")? == 1 {
            return Ok(MessageChange::Done);
        }
        self.unchanged(&room, id, author).await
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
        let room_id = room;
        let room = text(&room.to_string());
        // The message's new revision sends the change to streams; its update also tells
        // whether the message exists, and the reaction is only stored or removed when it is a
        // live message of this room.
        let change = if on {
            (
                concat!(
                    "INSERT INTO chat_reactions (message_id, account_id, reaction, created_at) \
                 SELECT ?2, ?3, ?4, ?5 WHERE EXISTS ( \
                   SELECT 1 FROM chat_messages \
                   WHERE room_id = ?1 AND id = ?2 AND deleted_at IS NULL) AND ",
                    moderation::sql::may_speak!("?3", "?1", "?5"),
                    " ON CONFLICT (message_id, account_id, reaction) DO NOTHING"
                ),
                vec![
                    room.clone(),
                    number(id),
                    text(&account.to_string()),
                    text(reaction.as_str()),
                    time(now),
                ],
            )
        } else {
            (
                concat!(
                    "DELETE FROM chat_reactions \
                 WHERE message_id = ?2 AND account_id = ?3 AND reaction = ?4 AND EXISTS ( \
                   SELECT 1 FROM chat_messages \
                   WHERE room_id = ?1 AND id = ?2 AND deleted_at IS NULL) AND ",
                    moderation::sql::may_speak!("?3", "?1", "?5")
                ),
                vec![
                    room.clone(),
                    number(id),
                    text(&account.to_string()),
                    text(reaction.as_str()),
                    time(now),
                ],
            )
        };
        let results = self
            .batch(
                "set_chat_reaction",
                vec![
                    (
                        concat!(
                            "UPDATE chat_messages SET revision = ",
                            next_revision!(),
                            " WHERE room_id = ?1 AND id = ?2 AND deleted_at IS NULL \
                               AND ?5 != EXISTS (SELECT 1 FROM chat_reactions \
                                 WHERE message_id = ?2 AND account_id = ?3 AND reaction = ?4) AND ",
                            moderation::sql::may_speak!("?3", "?1", "?6")
                        ),
                        vec![
                            room.clone(),
                            number(id),
                            text(&account.to_string()),
                            text(reaction.as_str()),
                            JsValue::from(i32::from(on)),
                            time(now),
                        ],
                    ),
                    change,
                ],
            )
            .await?;
        if Self::changed(&results, 0, "set_chat_reaction")? == 1 {
            return Ok(MessageChange::Done);
        }
        if let Some(bar) = self.bar(room_id, account, now).await? {
            return Ok(MessageChange::Barred(bar));
        }
        // Already so, or no such message.
        let live: Option<AuthorRow> = self
            .first(
                "chat_message_author",
                "SELECT author_id FROM chat_messages \
                 WHERE room_id = ?1 AND id = ?2 AND deleted_at IS NULL",
                vec![room, number(id)],
            )
            .await?;
        Ok(if live.is_some() {
            MessageChange::Done
        } else {
            MessageChange::NotFound
        })
    }

    async fn start_typing(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
        until: Timestamp,
    ) -> StoreResult<()> {
        self.changes(
            "start_chat_typing",
            concat!(
                "INSERT INTO chat_typing (room_id, account_id, since_at, until_at) \
             SELECT ?1, ?2, ?3, ?4 WHERE ",
                moderation::sql::may_speak!("?2", "?1", "?3"),
                " ON CONFLICT (room_id, account_id) DO UPDATE SET \
               since_at = CASE WHEN chat_typing.until_at <= ?3 THEN excluded.since_at \
                          ELSE chat_typing.since_at END, \
               until_at = excluded.until_at"
            ),
            vec![
                text(&room.to_string()),
                text(&account.to_string()),
                time(now),
                time(until),
            ],
        )
        .await
        .map(drop)
    }

    async fn stop_typing(&self, room: RoomId, account: AccountId) -> StoreResult<()> {
        self.changes(
            "stop_chat_typing",
            "DELETE FROM chat_typing WHERE room_id = ?1 AND account_id = ?2",
            vec![text(&room.to_string()), text(&account.to_string())],
        )
        .await
        .map(drop)
    }

    async fn activity(
        &self,
        room: RoomId,
        viewer: AccountId,
        now: Timestamp,
        max_typing: Option<u32>,
    ) -> StoreResult<RoomActivity> {
        let room = text(&room.to_string());
        // One or two indexed rows in one round trip; tests/harness/stream-reads.test.mjs holds
        // them to that.
        let mut statements = vec![(sql::ROOM_REVISION, vec![room.clone()])];
        if max_typing.is_some() {
            statements.push((
                sql::ROOM_TYPING,
                vec![
                    room,
                    text(&viewer.to_string()),
                    time(now),
                    JsValue::from(chat::store::MAX_TYPISTS_READ),
                ],
            ));
        }
        let results = self.batch("chat_activity", statements).await?;
        let revision = results
            .first()
            .ok_or(StoreError)?
            .results::<RevisionRow>()
            .map_err(failed("chat_activity"))?
            .first()
            .map_or(Ok(Revision::FIRST), |row| {
                Revision::from_stored(row.revision)
            })?;
        let typists = match (results.get(1), max_typing) {
            (Some(typing), Some(max_typing)) => {
                let mut rows = typing
                    .results::<TypistRow>()
                    .map_err(failed("chat_activity"))?;
                // SQLite counts a sort as reading a row even when there is none to sort.
                rows.sort_by(|a, b| (a.since_at, &a.account_id).cmp(&(b.since_at, &b.account_id)));
                rows.truncate(usize::try_from(max_typing).unwrap_or(usize::MAX));
                let typists = rows
                    .into_iter()
                    .map(|row| {
                        Ok(Typist {
                            account: AccountId::from_stored(&row.account_id)?,
                            name: row.username.map(Username::from_stored),
                        })
                    })
                    .collect::<StoreResult<_>>()?;
                Some(typists)
            }
            _ => None,
        };
        Ok(RoomActivity { revision, typists })
    }

    async fn delete_stale(
        &self,
        join_attempts_before: Timestamp,
        now: Timestamp,
    ) -> StoreResult<()> {
        self.batch(
            "delete_stale_chat_rows",
            vec![
                (
                    "DELETE FROM chat_join_attempts WHERE created_at < ?1",
                    vec![time(join_attempts_before)],
                ),
                (
                    "DELETE FROM chat_typing WHERE until_at <= ?1",
                    vec![time(now)],
                ),
            ],
        )
        .await
        .map(drop)
    }
}
