//! Chat rooms between signed-in people.
//!
//! Anyone signed in can create a room with a name and, to make it private, a password. Public
//! rooms are listed to everyone and open to anyone signed in. Private rooms are never listed to
//! people outside them: the only way in is the room's exact name and password, which makes the
//! person a member. Room names are unique across public and private rooms, ignoring case.
//! People appear under their username and profile picture; email addresses are never shown to
//! other people.
//!
//! Messages are plain text and may reply to an earlier message of the room. Their authors can
//! edit and delete them, and anyone in the room can add reactions from a fixed set. Every change
//! (a post, an edit, a deletion, a reaction) gives the message the room's next revision, and a
//! room's stream sends changes in revision order as server-sent events, with who else is
//! typing: the route checks the room every second (every two while nothing happens) with one
//! cheap read and reads changed messages only when there are some, and the stream ends before its
//! invocation's query limit, when clients reconnect from the last revision they saw. Creating rooms, looking rooms up by name and
//! posting are rate limited per account, and password checks against a private room are limited
//! per room whoever makes them, each in the same atomic step that counts it. A room's creator
//! can delete it, with its members and messages, hand it over or leave it, and `moderation` says
//! who may act on whom there. Every fifteen seconds an open stream checks that
//! the session is still live and the person can still open the room, and it ends at the
//! session's expiry; reconnecting is then refused like any request without a session or to a
//! room the person cannot open.
//!
//! A new message that mentions people (`@username`) leaves each of them who can read the room,
//! other than its author, a notification (`notifications`), stored with the message. Edits do
//! not notify; deleting the message deletes its mentions.
//!
//! A message pings a room as `<#room id>`, as in Discord. Only the id is stored, so a private
//! room's name never reaches anyone outside it: each reader's client names the rooms it can
//! open and shows the rest as closed. A notification quotes such a ping as `#room`.
//!
//! In local development a simulation (`ChatSimulation`, from `mock::chat`) can play simulated
//! people chatting in simulated public rooms; routes advance it when they read a room. Its
//! posts mention people like anyone's.

mod memory;
pub mod store;

use std::{ops::RangeInclusive, sync::Arc, time::Duration};

use async_trait::async_trait;

use axum::{
    Json,
    extract::{Path, Query, State, rejection::JsonRejection, rejection::QueryRejection},
    http::{HeaderMap, StatusCode},
    response::Response,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::{
    AppState,
    auth::credentials::{RoomPassword, RoomPasswordDigest, Username},
    auth::{self, stream::StreamSession},
    clock::{Timer, Timestamp},
    error::{ApiError, ErrorBody, ErrorResponse},
    limits::{Action, Exact, Window},
    market::InstrumentId,
    moderation::{
        self, Deed, PlatformRole,
        blocks::BlockStore,
        decide,
        reports::{self, ReportStore},
        standing::{self, Rank},
        store::{Effect, ModerationStore, Scope},
    },
    schema::{self, named_schema, wire_enum},
    sse,
    store::{AccountId, AvatarId, MessageId, Revision, RoomId, StoreError},
};
use store::{
    ChatStore, CreatedRoom, JoinAttempt, Marker, MessageChange, MessageLimits, MessageRange,
    MessageRecord, NewMessage, NewRoom, Posted, ReplyRecord, RoomRecord,
};

pub const ROOM_NAME_CHARS: RangeInclusive<usize> = 3..=40;
pub const MAX_MESSAGE_CHARS: usize = 1_000;
/// Holds the largest valid message at the worst JSON encoding of 6 bytes per character.
pub const MESSAGE_BODY_LIMIT_BYTES: usize = 8 * 1024;
/// Messages per history page.
pub const MESSAGE_PAGE: u32 = 50;
/// Rooms listed at most; private rooms the person is in come first.
pub const MAX_LISTED_ROOMS: u32 = 200;
/// Rooms one account may create.
pub const MAX_OWNED_ROOMS: u32 = 20;
/// How long an attempt is kept: as long as either limit on them counts it.
const JOIN_ATTEMPT_RETENTION: Duration = longest(
    Exact::FindRoom.quota().per,
    Exact::GuessRoomPassword.quota().per,
);

const fn longest(a: Duration, b: Duration) -> Duration {
    if a.as_secs() >= b.as_secs() { a } else { b }
}

/// Shorter messages may repeat freely: people say "gm" and send the same emoji.
pub const MIN_REPEATED_CHARS: usize = 16;
/// Replies an edit sends again with their new preview, the newest first; older ones
/// show it once reloaded. A message answered a thousand times must not cost thousands of rows.
pub const MAX_TOUCHED_REPLIES: u32 = MESSAGE_PAGE;
/// Messages sent from one read at most; the next read continues after them.
const STREAM_BATCH: u32 = 100;
/// Someone is shown typing for this long after their client last said so. Clients renew it
/// about every three seconds while the person types.
pub const TYPING_TTL: Duration = Duration::from_secs(6);
/// People named as typing at most; clients say "Several people are typing" past three.
pub const MAX_TYPING: u32 = 10;
/// Characters of the replied-to message shown above a reply.
pub const REPLY_EXCERPT_CHARS: usize = 100;
/// Distinct people one message notifies at most; names past them are ignored.
pub const MAX_MENTIONS: usize = 10;
/// Distinct markets one message pings at most; tokens past them are left as plain text.
pub const MAX_MARKET_PINGS: usize = 5;
/// Characters of a message a mention notification quotes, its ellipsis included.
pub const MENTION_EXCERPT_CHARS: usize = 140;
/// How a notification quotes a room a message pings, whose name its reader may not know.
const QUOTED_ROOM: &str = "#room";

/// Storage behind chat, the timer that paces its streams and, in local development, the
/// simulation.
pub struct ChatServices {
    pub store: Arc<dyn ChatStore>,
    pub moderation: Arc<dyn ModerationStore>,
    pub reports: Arc<dyn ReportStore>,
    pub blocks: Arc<dyn BlockStore>,
    pub timer: Arc<dyn Timer>,
    pub simulation: Option<Arc<dyn ChatSimulation>>,
}

/// Simulated people chatting in simulated public rooms, for local development. The routes
/// prepare it before listing rooms and advance a room before reading it.
#[async_trait]
pub trait ChatSimulation: Send + Sync {
    /// Makes sure the simulated people and rooms exist.
    async fn prepare(&self, now: Timestamp);
    /// Slow upkeep, such as fetching simulated people's pictures, run from open streams
    /// between reads, where nobody waits on it.
    async fn tend(&self, now: Timestamp);
    /// Plays the room's simulated conversation up to `now` and returns who of the simulated
    /// people is typing in it; nothing for a room it does not play. Failures are logged, not
    /// returned, so real chat goes on without the simulation.
    async fn advance(&self, room: RoomId, now: Timestamp) -> Vec<AuthorName>;
}

/// Storage failures are logged by the adapter and reported as a chat outage.
fn unavailable(_: StoreError) -> ApiError {
    ApiError::ChatUnavailable
}

/// A room's name: words of letters, digits and `. _ - '`, single spaced.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct RoomName(String);

impl RoomName {
    pub fn parse(value: &str) -> Option<Self> {
        let name = value.split_whitespace().collect::<Vec<_>>().join(" ");
        (ROOM_NAME_CHARS.contains(&name.chars().count())
            && name
                .chars()
                .all(|c| c.is_alphanumeric() || " ._-'".contains(c)))
        .then_some(Self(name))
    }

    /// Rebuilds a name read from storage, which only holds parsed names.
    #[cfg_attr(
        not(target_arch = "wasm32"),
        allow(dead_code, reason = "used by the D1 adapter")
    )]
    pub(crate) fn from_stored(value: String) -> Self {
        Self(value)
    }

    /// Names are unique by this key: the name in lowercase.
    pub fn key(&self) -> String {
        self.0.to_lowercase()
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

named_schema!(
    RoomName,
    schema::string()
        .min_length(Some(*ROOM_NAME_CHARS.start()))
        .max_length(Some(*ROOM_NAME_CHARS.end()))
        .description(Some(
            "Letters, digits, spaces and . _ - ' only. Unique across rooms, ignoring case."
        ))
);

named_schema!(
    RoomId,
    schema::string()
        .pattern(Some(schema::UUID_PATTERN))
        .examples(["0b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d"])
);

/// How a person appears as an author, in chat, typing lists and mentions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct AuthorName(String);

impl AuthorName {
    /// A name already shown as an author's: a simulated person's username, or a stored copy.
    pub(crate) fn trusted(name: String) -> Self {
        Self(name)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl From<Username> for AuthorName {
    fn from(username: Username) -> Self {
        Self(username.as_str().to_owned())
    }
}

named_schema!(
    AuthorName,
    schema::string()
        .min_length(Some(1))
        .max_length(Some(Username::MAX_CHARS))
        .description(Some(
            "The author's username. An account made before usernames existed shows a generated \
             name with a space, such as `Trader 3F9A1C2B77D0`, which no username can take. Names \
             tell authors apart."
        ))
);

/// How an author appears: their username, or for an account made before usernames existed, a
/// generated name from 48 bits of the account id, so two people practically never share one. It
/// never derives from their email address.
pub(crate) fn author_name(username: Option<Username>, account: &AccountId) -> AuthorName {
    username.map_or_else(
        || AuthorName(format!("Trader {}", account.tag())),
        AuthorName::from,
    )
}

/// Who a new message mentions, and what their notifications quote.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mentions {
    /// Username keys (`Username::key`), each once, in the order they first appear; at most
    /// `MAX_MENTIONS`. Names no account has notify nobody.
    pub keys: Vec<String>,
    /// The message as one line, at most `MENTION_EXCERPT_CHARS`.
    pub excerpt: String,
}

impl Mentions {
    /// The `@name` mentions in a message's text: an `@` at the start or after a character that is
    /// not a letter, digit or underscore, then a username, ended by such a character or the end.
    /// None when there are none.
    pub fn of(body: &str) -> Option<Self> {
        let word = |c: char| c.is_alphanumeric() || c == '_';
        let mut keys: Vec<String> = Vec::new();
        let mut previous: Option<char> = None;
        for (index, c) in body.char_indices() {
            let starts = c == '@' && !previous.is_some_and(word);
            previous = Some(c);
            if !starts || keys.len() == MAX_MENTIONS {
                continue;
            }
            let rest = &body[index + 1..];
            let end = rest
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .unwrap_or(rest.len());
            if rest[end..].chars().next().is_some_and(word) {
                continue;
            }
            if let Some(name) = Username::parse(&rest[..end])
                && !keys.contains(&name.key())
            {
                keys.push(name.key());
            }
        }
        (!keys.is_empty()).then(|| Self {
            keys,
            excerpt: mention_excerpt(body),
        })
    }
}

/// A market pinged in a message (`$BTC-PERP`), with its snapshot price when posted.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct MarketPing {
    pub instrument: InstrumentId,
    /// Last price when the message was posted; absent if unavailable at the time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(exclusive_minimum = 0)]
    pub price: Option<f64>,
    /// 24 hour change ratio when the message was posted (`0.05` for `+5%`); absent if unavailable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change_24h: Option<f64>,
}

/// Extracts distinct `$INSTRUMENT` market ping ids from a message's text, in order of first
/// appearance, at most `MAX_MARKET_PINGS`.
///
/// Matches `$` at the start or after a character that is not a word character or `$`, followed by
/// a canonical `InstrumentId` (`BASE-QUOTE` or `BASE-PERP`), ended by a character that is not a
/// word character or `-` (or the end).
pub fn parse_market_pings(body: &str) -> Vec<InstrumentId> {
    let word = |c: char| c.is_alphanumeric() || c == '_';
    let mut ids: Vec<InstrumentId> = Vec::new();
    let mut previous: Option<char> = None;
    for (index, c) in body.char_indices() {
        let starts = c == '$' && !previous.is_some_and(|prev| word(prev) || prev == '$');
        previous = Some(c);
        if !starts || ids.len() == MAX_MARKET_PINGS {
            continue;
        }
        let rest = &body[index + 1..];
        let end = rest
            .find(|c: char| !(c.is_ascii_uppercase() || c.is_ascii_digit() || c == '-'))
            .unwrap_or(rest.len());
        if rest[end..]
            .chars()
            .next()
            .is_some_and(|next| word(next) || next == '-')
        {
            continue;
        }
        if let Some(id) = InstrumentId::parse(&rest[..end])
            && !ids.contains(&id)
        {
            ids.push(id);
        }
    }
    ids
}

/// Resolves market pings in `ids`, keeping any snapshot already in `existing` and reading prices
/// for newly added listed markets in one batch. Never fails chat posting if market data is absent
/// or unavailable; unlisted ids are omitted.
async fn resolve_pings(
    state: &AppState,
    ids: &[InstrumentId],
    existing: &[MarketPing],
) -> Vec<MarketPing> {
    if ids.is_empty() {
        return Vec::new();
    }
    let missing: Vec<InstrumentId> = ids
        .iter()
        .filter(|id| !existing.iter().any(|ping| &ping.instrument == *id))
        .cloned()
        .collect();
    let mut resolved: Vec<MarketPing> = Vec::new();
    if !missing.is_empty()
        && let Ok(market) = state.market()
        && let Ok(catalog) = market.instruments().await
    {
        let valid: Vec<InstrumentId> = missing
            .into_iter()
            .filter(|id| catalog.iter().any(|item| &item.id == id))
            .collect();
        if !valid.is_empty() {
            let prices = market.last_prices(&valid).await;
            for instrument in valid {
                let (price, change_24h) = match prices.get(&instrument) {
                    Some(quote) if quote.last.is_finite() && quote.last > 0.0 => {
                        let change = (quote.open_24h.is_finite()
                            && quote.open_24h > 0.0
                            && quote.change_24h().is_finite())
                        .then(|| quote.change_24h());
                        (Some(quote.last), change)
                    }
                    _ => (None, None),
                };
                resolved.push(MarketPing {
                    instrument,
                    price,
                    change_24h,
                });
            }
        }
    }
    ids.iter()
        .filter_map(|id| {
            existing
                .iter()
                .find(|ping| &ping.instrument == id)
                .or_else(|| resolved.iter().find(|ping| &ping.instrument == id))
                .cloned()
        })
        .collect()
}

/// The message as one line: runs of whitespace become single spaces, and a longer message is
/// cut to `MENTION_EXCERPT_CHARS` with a trailing `…`.
fn mention_excerpt(body: &str) -> String {
    let body = quote_room_pings(body);
    let line = body.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= MENTION_EXCERPT_CHARS {
        return line;
    }
    let cut: String = line.chars().take(MENTION_EXCERPT_CHARS - 1).collect();
    format!("{}…", cut.trim_end())
}

/// The text with each room ping (`<#room id>`) quoted as `#room`, since a notification goes to
/// people who may not be able to open the room it names.
fn quote_room_pings(body: &str) -> String {
    let mut out = String::with_capacity(body.len());
    let mut rest = body;
    while let Some(at) = rest.find("<#") {
        out.push_str(&rest[..at]);
        let after = &rest[at + 2..];
        match after.find('>') {
            Some(end) if RoomId::parse(&after[..end]).is_some() => {
                out.push_str(QUOTED_ROOM);
                rest = &after[end + 1..];
            }
            _ => {
                out.push_str("<#");
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum RoomVisibility {
    /// Listed to everyone and open to anyone signed in.
    Public,
    /// Never listed outside the room; joined with its name and password.
    Private,
}

wire_enum!(
    /// A reaction someone adds under a message, shown as 👍 ❤️ 😂 😮 😢 🔥 🚀 👀.
    Reaction {
        Like = "like",
        Love = "love",
        Laugh = "laugh",
        Wow = "wow",
        Sad = "sad",
        Fire = "fire",
        Rocket = "rocket",
        Eyes = "eyes",
    }
);

#[derive(Debug, Serialize, ToSchema)]
pub struct ChatRoom {
    id: RoomId,
    name: RoomName,
    visibility: RoomVisibility,
    /// True for the room's owner: its creator, or whoever they gave it to.
    owned: bool,
    /// Whether the person moderates it: as its owner, its moderator or, when it is public, staff.
    moderates: bool,
    /// Whether the person left it, which only a public room still lists.
    left: bool,
    /// Until when the person may not speak there.
    #[serde(skip_serializing_if = "Option::is_none")]
    timed_out_until_ms: Option<Timestamp>,
}

impl ChatRoom {
    pub(crate) fn new(
        room: RoomRecord,
        viewer: AccountId,
        role: PlatformRole,
        now: Timestamp,
    ) -> Self {
        let owned = room.owner == viewer;
        let moderates = room.power(viewer, role, now) > Rank::Member;
        let timed_out = room.timed_out_until.filter(|until| *until > now);
        Self {
            id: room.id,
            name: room.name,
            visibility: if room.private {
                RoomVisibility::Private
            } else {
                RoomVisibility::Public
            },
            owned,
            moderates,
            left: room.left,
            timed_out_until_ms: timed_out,
        }
    }
}

/// What the room picker shows: the rooms the person can open.
#[derive(Debug, Serialize, ToSchema)]
pub struct RoomDirectory {
    /// Private rooms the person created or joined first, then public rooms, each by name.
    // Utoipa takes literal limits; a test holds them to the constants.
    #[schema(max_items = 200)]
    rooms: Vec<ChatRoom>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ChatAuthor {
    id: AccountId,
    name: AuthorName,
    /// The author's current profile picture, if they uploaded one.
    #[serde(skip_serializing_if = "Option::is_none")]
    avatar: Option<AvatarId>,
    /// True when the signed-in person wrote the message.
    mine: bool,
    /// Whether the signed-in person blocked them. Clients fold what they wrote away.
    blocked: bool,
}

impl ChatAuthor {
    fn new(
        account: AccountId,
        name: Option<Username>,
        avatar: Option<AvatarId>,
        viewer: AccountId,
        blocked: bool,
    ) -> Self {
        Self {
            id: account,
            name: author_name(name, &account),
            avatar,
            mine: account == viewer,
            blocked,
        }
    }
}

/// The message a reply answers.
#[derive(Debug, Serialize, ToSchema)]
pub struct RoomReply {
    id: MessageId,
    author: ChatAuthor,
    /// The start of its text. Absent once it is deleted.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(min_length = 1, max_length = 100)]
    excerpt: Option<String>,
}

impl RoomReply {
    fn new(reply: ReplyRecord, viewer: AccountId) -> Self {
        Self {
            id: reply.id,
            author: ChatAuthor::new(
                reply.author,
                reply.author_name,
                reply.author_avatar,
                viewer,
                reply.blocked,
            ),
            excerpt: (!reply.deleted && !reply.body.is_empty())
                .then(|| reply.body.chars().take(REPLY_EXCERPT_CHARS).collect()),
        }
    }
}

/// How many people added one reaction to a message.
#[derive(Debug, Serialize, ToSchema)]
pub struct RoomReaction {
    reaction: Reaction,
    #[schema(minimum = 1)]
    count: u32,
    /// True when the signed-in person is one of them.
    mine: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RoomMessage {
    /// History pages by it.
    id: MessageId,
    /// The room's revision of the message's latest change. Streams resume after the highest
    /// revision a client has seen.
    revision: Revision,
    author: ChatAuthor,
    /// Plain text.
    #[schema(min_length = 1, max_length = 1000)]
    body: String,
    sent_at_ms: Timestamp,
    /// When its author last edited it.
    #[serde(skip_serializing_if = "Option::is_none")]
    edited_at_ms: Option<Timestamp>,
    /// The message this one replies to.
    #[serde(skip_serializing_if = "Option::is_none")]
    reply: Option<RoomReply>,
    /// Each kind of reaction once, in the order they were first added.
    // Utoipa takes literal limits; a test holds this one to `Reaction::ALL`.
    #[schema(max_items = 8)]
    reactions: Vec<RoomReaction>,
    /// Markets pinged in the message (`$BTC-PERP`), with their snapshot price when posted.
    // Utoipa takes literal limits; a test holds this one to `MAX_MARKET_PINGS`.
    #[schema(max_items = 5)]
    pings: Vec<MarketPing>,
    /// Whether a report of it is open. Only those who moderate the room and stand above its author
    /// learn of it.
    reported: bool,
}

impl RoomMessage {
    /// The message as `viewer` sees it, who acts in the room as `power`.
    pub(crate) fn new(record: MessageRecord, viewer: AccountId, power: Rank) -> Self {
        Self {
            reported: record.reported_to(power),
            id: record.id,
            revision: record.revision,
            author: ChatAuthor::new(
                record.author,
                record.author_name,
                record.author_avatar,
                viewer,
                record.blocked,
            ),
            body: record.body,
            sent_at_ms: record.created_at,
            edited_at_ms: record.edited_at,
            reply: record.reply.map(|reply| RoomReply::new(reply, viewer)),
            reactions: record
                .reactions
                .into_iter()
                .map(|count| RoomReaction {
                    reaction: count.reaction,
                    count: count.count,
                    mine: count.mine,
                })
                .collect(),
            pings: record.pings,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RoomMessagePage {
    /// Oldest first.
    #[schema(max_items = 50)]
    messages: Vec<RoomMessage>,
    /// True when older messages exist; request them with `before` set to the first id.
    has_more: bool,
}

/// One server-sent event of a room's stream.
#[derive(Debug, Serialize, ToSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RoomEvent {
    /// A new or changed message, in revision order. Clients replace a message they have with
    /// the same id.
    Message { message: Box<RoomMessage> },
    /// A message was deleted.
    Deleted { id: MessageId, revision: Revision },
    /// The usernames of the other people typing, sent when they change. Empty when nobody is.
    Typing {
        #[schema(max_items = 10)]
        people: Vec<AuthorName>,
    },
    /// A message was reported, or its report was closed. Sent only to those who moderate the room.
    Reported { id: MessageId, reported: bool },
    /// What the person may do in the room changed.
    Standing { room: ChatRoom },
    /// The stream is open and nothing new arrived. Sent first when the room is quiet.
    Heartbeat {},
    /// Reading the room failed; the stream ends after this event.
    Error { error: ErrorBody },
}

impl RoomEvent {
    /// The event for a changed message; none for a marker, which is the stream's own.
    fn change(record: MessageRecord, viewer: AccountId, power: Rank) -> Option<Self> {
        if let Some(marker) = record.marker {
            let reported = record.reported_to(power);
            record
                .reply
                .filter(|_| marker == Marker::Report && power > Rank::Member)
                .filter(|message| message.author != viewer)
                .map(|message| Self::Reported {
                    id: message.id,
                    reported,
                })
        } else if record.deleted {
            Some(Self::Deleted {
                id: record.id,
                revision: record.revision,
            })
        } else {
            Some(Self::Message {
                message: Box::new(RoomMessage::new(record, viewer, power)),
            })
        }
    }
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateRoomRequest {
    // Parsed by the handler so a malformed value gets its own error code.
    #[schema(value_type = RoomName)]
    name: String,
    /// Makes the room private. Leave it out for a public room.
    #[serde(default)]
    #[schema(value_type = Option<RoomPassword>)]
    password: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct JoinRoomRequest {
    #[schema(value_type = RoomName)]
    name: String,
    /// Needed for a private room; a public room needs none.
    #[serde(default)]
    #[schema(value_type = Option<RoomPassword>)]
    password: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RoomMessageRequest {
    /// Trimmed before it is stored.
    #[schema(min_length = 1, max_length = 1000)]
    body: String,
    /// The id of a message in the same room this one replies to.
    #[serde(default)]
    reply_to: Option<MessageId>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RoomMessageEdit {
    /// The new text. Trimmed before it is stored.
    #[schema(min_length = 1, max_length = 1000)]
    body: String,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct RoomMessagesQuery {
    /// Only messages older than this id, to page back through history.
    before: Option<MessageId>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct RoomStreamQuery {
    /// The highest message revision already seen, or 0 for none.
    after: Revision,
}

/// Requests that name a room by id get 404 for any room the person cannot open, so private
/// rooms cannot be discovered by id.
pub(crate) fn room_id(value: &str) -> Result<RoomId, ApiError> {
    RoomId::parse(value).ok_or(ApiError::UnknownRoom)
}

/// A message id from a path; anything else names no message.
pub(crate) fn message_id(value: &str) -> Result<MessageId, ApiError> {
    MessageId::parse(value).ok_or(ApiError::UnknownMessage)
}

/// Message text as stored: trimmed, not empty and within the limit.
fn message_text(body: &str) -> Result<&str, ApiError> {
    let text = body.trim();
    if text.is_empty() || text.chars().count() > MAX_MESSAGE_CHARS {
        return Err(ApiError::InvalidRequest);
    }
    Ok(text)
}

impl ChatServices {
    /// The room if the person can open it, else 404.
    pub(crate) async fn open_room(
        &self,
        room: RoomId,
        viewer: AccountId,
    ) -> Result<RoomRecord, ApiError> {
        self.store
            .accessible_room(room, viewer)
            .await
            .map_err(unavailable)?
            .ok_or(ApiError::UnknownRoom)
    }
}

/// The refusal for a change to a message the person did not make or cannot see.
fn refused(change: MessageChange) -> Result<(), ApiError> {
    match change {
        MessageChange::Done => Ok(()),
        MessageChange::NotFound => Err(ApiError::UnknownMessage),
        MessageChange::NotAuthor => Err(ApiError::MessageNotOwned),
        MessageChange::Barred(bar) => Err(bar.into()),
    }
}

/// The message as the person now sees it, after a change they made.
async fn current_message(
    chat: &ChatServices,
    room: RoomId,
    id: MessageId,
    viewer: AccountId,
    power: Rank,
) -> Result<Json<RoomMessage>, ApiError> {
    let record = chat
        .store
        .message(room, id, viewer)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::UnknownMessage)?;
    Ok(Json(RoomMessage::new(record, viewer, power)))
}

/// Lists the rooms the person can open.
#[utoipa::path(
    get,
    path = "/v1/chat/rooms",
    tag = "chat",
    security(("session" = [])),
    responses(
        (status = 200, description = "Public rooms, and private rooms the person is in", body = RoomDirectory),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn list_rooms(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<RoomDirectory>, ApiError> {
    let account = auth::authenticate(&state, &headers).await?.account;
    let viewer = account.id;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    if let Some(simulation) = &chat.simulation {
        simulation.prepare(now).await;
    }
    let rooms = chat
        .store
        .rooms(viewer, MAX_LISTED_ROOMS)
        .await
        .map_err(unavailable)?;
    Ok(Json(RoomDirectory {
        rooms: rooms
            .into_iter()
            .map(|room| ChatRoom::new(room, viewer, account.role, now))
            .collect(),
    }))
}

/// Creates a room owned by the person. With a password it is private.
#[utoipa::path(
    post,
    path = "/v1/chat/rooms",
    tag = "chat",
    security(("session" = [])),
    request_body = CreateRoomRequest,
    responses(
        (status = 201, description = "The room was created", body = ChatRoom),
        (status = 400, description = "Malformed request, room name or password", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "The account is suspended from chat", body = ErrorResponse),
        (status = 409, description = "The name is taken, or the person has the most rooms allowed", body = ErrorResponse),
        (status = 429, description = "Too many rooms looked up by name", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn create_room(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<CreateRoomRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<ChatRoom>), ApiError> {
    let session = auth::authenticate(&state, &headers).await?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let name = RoomName::parse(&body.name).ok_or(ApiError::InvalidRoomName)?;
    let password = body
        .password
        .as_deref()
        .map(|password| RoomPassword::parse(password).ok_or(ApiError::InvalidRoomPassword))
        .transpose()?;
    let services = state.services()?;
    let chat = state.chat()?;
    state.spend(Action::CreateRoom, session.account.id, 1)?;
    let id = RoomId::new();
    let room = NewRoom {
        id,
        name,
        owner: session.account.id,
        password: password
            .as_ref()
            .map(|password| RoomPasswordDigest::new(&services.secret, &id, password)),
        created_at: services.clock.now(),
    };
    match chat
        .store
        .create_room(&room, MAX_OWNED_ROOMS)
        .await
        .map_err(unavailable)?
    {
        CreatedRoom::Created => {}
        // Saying a name is taken says a room has it, so it spends a lookup, as joining does.
        CreatedRoom::NameTaken => {
            reserve_lookup(chat, session.account.id, room.created_at).await?;
            return Err(ApiError::RoomNameTaken);
        }
        CreatedRoom::Suspended => return Err(ApiError::ChatSuspended),
        CreatedRoom::LimitReached => return Err(ApiError::RoomLimitReached),
    }
    tracing::info!(private = room.password.is_some(), "chat_room_created");
    let record = RoomRecord {
        id,
        name: room.name,
        private: room.password.is_some(),
        owner: room.owner,
        moderator: false,
        timed_out_until: None,
        left: false,
    };
    Ok((
        StatusCode::CREATED,
        Json(ChatRoom::new(
            record,
            session.account.id,
            session.account.role,
            room.created_at,
        )),
    ))
}

/// Deletes a room the person owns or, as staff, a public one, with its members and messages.
#[utoipa::path(
    delete,
    path = "/v1/chat/rooms/{room}",
    tag = "chat",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room")),
    responses(
        (status = 204, description = "The room was deleted"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "Someone else owns the room", body = ErrorResponse),
        (status = 404, description = "No such room, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn delete_room(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let room = room_id(&room)?;
    let chat = state.chat()?;
    let record = chat.open_room(room, viewer).await?;
    let deed = Deed {
        actor: viewer,
        target: record.owner,
        scope: Scope::Room(room),
        report: None,
        reason: None,
        effect: Effect::DeleteRoom,
    };
    decide(&state, chat, deed, standing::may_delete_room)
        .await
        .map_err(|error| match error {
            ApiError::NotAllowed => ApiError::RoomNotOwned,
            other => other,
        })?;
    tracing::info!("chat_room_deleted");
    Ok(StatusCode::NO_CONTENT)
}

/// Counts one lookup of a room by name against the account's limit.
async fn reserve_lookup(
    chat: &ChatServices,
    account: AccountId,
    now: Timestamp,
) -> Result<(), ApiError> {
    let window = Window::new(Exact::FindRoom, now);
    chat.store
        .admit_join(JoinAttempt::Lookup(account), window)
        .await
        .map_err(unavailable)?
        .admitted(now)
}

/// Joins a room by its exact name. A private room also needs its password, and joining makes
/// the person a member; a public room needs none. Any mismatch gets the same refusal. Lookups
/// are limited per account, and password checks per room.
#[utoipa::path(
    post,
    path = "/v1/chat/memberships",
    tag = "chat",
    security(("session" = [])),
    request_body = JoinRoomRequest,
    responses(
        (status = 200, description = "The person can open the room", body = ChatRoom),
        (status = 400, description = "Malformed request", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "No room matches that name and password", body = ErrorResponse),
        (status = 429, description = "Too many attempts to join, by the person or at the room", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn join_room(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<JoinRoomRequest>, JsonRejection>,
) -> Result<Json<ChatRoom>, ApiError> {
    let account = auth::authenticate(&state, &headers).await?.account;
    let viewer = account.id;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    // A malformed name or password matches no room, so it is refused without being counted.
    let name = RoomName::parse(&body.name).ok_or(ApiError::RoomJoinRefused)?;
    let password = body
        .password
        .as_deref()
        .map(|password| RoomPassword::parse(password).ok_or(ApiError::RoomJoinRefused))
        .transpose()?;
    let services = state.services()?;
    let chat = state.chat()?;
    let now = services.clock.now();
    // Counted before the lookup, so every probe spends an attempt.
    reserve_lookup(chat, viewer, now).await?;
    let stored = chat
        .store
        .room_named(&name.key())
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::RoomJoinRefused)?;
    let Some(digest) = &stored.password else {
        chat.moderation
            .return_to(stored.room.id, viewer)
            .await
            .map_err(unavailable)?;
        // Someone shut out of it is refused like anyone who does not know the room.
        let room = chat
            .open_room(stored.room.id, viewer)
            .await
            .map_err(|error| match error {
                ApiError::UnknownRoom => ApiError::RoomJoinRefused,
                other => other,
            })?;
        return Ok(Json(ChatRoom::new(room, viewer, account.role, now)));
    };
    let password = password.ok_or(ApiError::RoomJoinRefused)?;
    // Counted before the check, whoever guesses, so many accounts cannot share the work.
    let guess = JoinAttempt::Guess {
        room: stored.room.id,
        by: viewer,
    };
    chat.store
        .admit_join(guess, Window::new(Exact::GuessRoomPassword, now))
        .await
        .map_err(unavailable)?
        .admitted(now)?;
    if !digest.matches(&services.secret, &stored.room.id, &password) {
        tracing::info!("chat_join_refused");
        return Err(ApiError::RoomJoinRefused);
    }
    // Someone shut out or suspended is refused whatever they know, in the statement that joins.
    if !chat
        .store
        .add_member(stored.room.id, viewer, now)
        .await
        .map_err(unavailable)?
    {
        return Err(ApiError::RoomJoinRefused);
    }
    tracing::info!("chat_room_joined");
    let room = chat.open_room(stored.room.id, viewer).await?;
    Ok(Json(ChatRoom::new(room, viewer, account.role, now)))
}

/// A page of the room's messages, oldest first: the newest, or those before `before`.
#[utoipa::path(
    get,
    path = "/v1/chat/rooms/{room}/messages",
    tag = "chat",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room"), RoomMessagesQuery),
    responses(
        (status = 200, description = "Messages, oldest first", body = RoomMessagePage),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn room_messages(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<RoomMessagesQuery>, QueryRejection>,
) -> Result<Json<RoomMessagePage>, ApiError> {
    let account = auth::authenticate(&state, &headers).await?.account;
    let viewer = account.id;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let room = room_id(&room)?;
    let chat = state.chat()?;
    let now = state.services()?.clock.now();
    let record = chat.open_room(room, viewer).await?;
    let power = record.power(viewer, account.role, now);
    if let (Some(simulation), None) = (&chat.simulation, query.before) {
        simulation
            .advance(room, state.services()?.clock.now())
            .await;
    }
    let mut records = chat
        .store
        .messages(
            room,
            viewer,
            MessageRange::Before(query.before),
            MESSAGE_PAGE + 1,
        )
        .await
        .map_err(unavailable)?;
    let has_more = records.len() > MESSAGE_PAGE as usize;
    records.truncate(MESSAGE_PAGE as usize);
    records.reverse();
    Ok(Json(RoomMessagePage {
        messages: records
            .into_iter()
            .map(|record| RoomMessage::new(record, viewer, power))
            .collect(),
        has_more,
    }))
}

/// Posts a plain-text message to the room, optionally as a reply to one of its messages. Rate
/// limited per account. The person stops showing as typing, and each person the message
/// mentions who can read the room gets a notification.
#[utoipa::path(
    post,
    path = "/v1/chat/rooms/{room}/messages",
    tag = "chat",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room")),
    request_body = RoomMessageRequest,
    responses(
        (status = 201, description = "The message was posted", body = RoomMessage),
        (status = 403, description = "The person is timed out there, or suspended from chat", body = ErrorResponse),
        (status = 400, description = "Malformed request, or an empty or long message", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room, a private room the person is not in, or no such message to reply to", body = ErrorResponse),
        (status = 429, description = "Too many messages", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn post_message(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<RoomMessageRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<RoomMessage>), ApiError> {
    let account = auth::authenticate(&state, &headers).await?.account;
    let viewer = account.id;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let text = message_text(&body.body)?;
    let room = room_id(&room)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    let record = chat.open_room(room, viewer).await?;
    let power = record.power(viewer, account.role, now);
    if let Some(reply_to) = body.reply_to {
        chat.store
            .message(room, reply_to, viewer)
            .await
            .map_err(unavailable)?
            .ok_or(ApiError::UnknownMessage)?;
    }
    let ping_ids = parse_market_pings(text);
    let pings = resolve_pings(&state, &ping_ids, &[]).await;
    let message = NewMessage {
        room,
        author: viewer,
        body: text.to_owned(),
        reply_to: body.reply_to,
        created_at: now,
        pings,
    };
    let limits = MessageLimits {
        sent: Window::new(Exact::PostMessage, now),
        repeated: (text.chars().count() >= MIN_REPEATED_CHARS)
            .then(|| Window::new(Exact::RepeatMessage, now)),
    };
    let mentions = Mentions::of(text);
    if let Some(mentions) = &mentions {
        let people = u32::try_from(mentions.keys.len()).unwrap_or(u32::MAX);
        state.spend(Action::Mention, viewer, people)?;
    }
    let id = chat
        .store
        .insert_message_within(&message, &limits, mentions.as_ref())
        .await
        .map_err(unavailable)?;
    let id = match id {
        Posted::Barred(bar) => return Err(bar.into()),
        Posted::Decided(admission) => admission.admitted(now)?,
    };
    // The message is stored; failing to clear the mark only leaves it to expire.
    if chat.store.stop_typing(room, viewer).await.is_err() {
        tracing::warn!("chat_typing_not_cleared");
    }
    let Json(message) = current_message(chat, room, id, viewer, power).await?;
    Ok((StatusCode::CREATED, Json(message)))
}

/// Replaces the text of a message the person wrote, and marks it edited.
#[utoipa::path(
    patch,
    path = "/v1/chat/rooms/{room}/messages/{message}",
    tag = "chat",
    security(("session" = [])),
    params(
        ("room" = RoomId, Path, description = "The room"),
        ("message" = MessageId, Path, description = "The message")
    ),
    request_body = RoomMessageEdit,
    responses(
        (status = 200, description = "The edited message", body = RoomMessage),
        (status = 400, description = "Malformed request, or an empty or long message", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "Someone else wrote the message, or the person may not speak there", body = ErrorResponse),
        (status = 404, description = "No such room or message, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn edit_message(
    Path((room, message)): Path<(String, String)>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<RoomMessageEdit>, JsonRejection>,
) -> Result<Json<RoomMessage>, ApiError> {
    let account = auth::authenticate(&state, &headers).await?.account;
    let viewer = account.id;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let text = message_text(&body.body)?;
    let room = room_id(&room)?;
    let message = message_id(&message)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    state.spend(Action::EditMessage, viewer, 1)?;
    let record = chat.open_room(room, viewer).await?;
    let power = record.power(viewer, account.role, now);
    let ping_ids = parse_market_pings(text);
    let pings = if ping_ids.is_empty() {
        Vec::new()
    } else {
        let existing = chat
            .store
            .message(room, message, viewer)
            .await
            .map_err(unavailable)?
            .map(|stored| stored.pings)
            .unwrap_or_default();
        resolve_pings(&state, &ping_ids, &existing).await
    };
    refused(
        chat.store
            .edit_message(room, message, viewer, text, &pings, now)
            .await
            .map_err(unavailable)?,
    )?;
    current_message(chat, room, message, viewer, power).await
}

/// Deletes a message the person wrote, with its reactions and the notifications its mentions
/// left.
#[utoipa::path(
    delete,
    path = "/v1/chat/rooms/{room}/messages/{message}",
    tag = "chat",
    security(("session" = [])),
    params(
        ("room" = RoomId, Path, description = "The room"),
        ("message" = MessageId, Path, description = "The message")
    ),
    responses(
        (status = 204, description = "The message was deleted"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "Someone else wrote the message", body = ErrorResponse),
        (status = 404, description = "No such room or message, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn delete_message(
    Path((room, message)): Path<(String, String)>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let room = room_id(&room)?;
    let message = message_id(&message)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    chat.open_room(room, viewer).await?;
    refused(
        chat.store
            .delete_message(room, message, viewer, now)
            .await
            .map_err(unavailable)?,
    )?;
    tracing::info!("chat_message_deleted");
    Ok(StatusCode::NO_CONTENT)
}

/// Adds or removes the person's reaction, then returns the message as they now see it.
async fn react(
    state: &AppState,
    headers: &HeaderMap,
    (room, message, reaction): (String, String, String),
    on: bool,
) -> Result<Json<RoomMessage>, ApiError> {
    let account = auth::authenticate(state, headers).await?.account;
    let viewer = account.id;
    let room = room_id(&room)?;
    let message = message_id(&message)?;
    let reaction = Reaction::parse(&reaction).ok_or(ApiError::InvalidRequest)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    state.spend(Action::React, viewer, 1)?;
    let record = chat.open_room(room, viewer).await?;
    let power = record.power(viewer, account.role, now);
    refused(
        chat.store
            .set_reaction(room, message, viewer, reaction, on, now)
            .await
            .map_err(unavailable)?,
    )?;
    current_message(chat, room, message, viewer, power).await
}

/// Adds the person's reaction to a message. Adding it again changes nothing.
#[utoipa::path(
    put,
    path = "/v1/chat/rooms/{room}/messages/{message}/reactions/{reaction}",
    tag = "chat",
    security(("session" = [])),
    params(
        ("room" = RoomId, Path, description = "The room"),
        ("message" = MessageId, Path, description = "The message"),
        ("reaction" = Reaction, Path, description = "The reaction")
    ),
    responses(
        (status = 200, description = "The message with the reaction", body = RoomMessage),
        (status = 403, description = "The person may not speak there", body = ErrorResponse),
        (status = 400, description = "Unknown reaction", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room or message, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn add_reaction(
    Path(path): Path<(String, String, String)>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<RoomMessage>, ApiError> {
    react(&state, &headers, path, true).await
}

/// Removes the person's reaction from a message. Removing one they did not add changes
/// nothing.
#[utoipa::path(
    delete,
    path = "/v1/chat/rooms/{room}/messages/{message}/reactions/{reaction}",
    tag = "chat",
    security(("session" = [])),
    params(
        ("room" = RoomId, Path, description = "The room"),
        ("message" = MessageId, Path, description = "The message"),
        ("reaction" = Reaction, Path, description = "The reaction")
    ),
    responses(
        (status = 200, description = "The message without the reaction", body = RoomMessage),
        (status = 403, description = "The person may not speak there", body = ErrorResponse),
        (status = 400, description = "Unknown reaction", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room or message, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn remove_reaction(
    Path(path): Path<(String, String, String)>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<RoomMessage>, ApiError> {
    react(&state, &headers, path, false).await
}

/// Marks the person typing in the room (`PUT`, for six seconds; clients renew it while they
/// type) or no longer typing (`DELETE`).
async fn typing(
    state: &AppState,
    headers: &HeaderMap,
    room: &str,
    on: bool,
) -> Result<StatusCode, ApiError> {
    let viewer = auth::authenticate(state, headers).await?.account.id;
    let room = room_id(room)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    state.spend(Action::Typing, viewer, 1)?;
    chat.open_room(room, viewer).await?;
    if on {
        chat.store
            .start_typing(room, viewer, now, now + TYPING_TTL)
            .await
    } else {
        chat.store.stop_typing(room, viewer).await
    }
    .map_err(unavailable)?;
    Ok(StatusCode::NO_CONTENT)
}

/// Shows the person typing in the room to the others there for the next six seconds.
#[utoipa::path(
    put,
    path = "/v1/chat/rooms/{room}/typing",
    tag = "chat",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room")),
    responses(
        (status = 204, description = "The person shows as typing"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn start_typing(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    typing(&state, &headers, &room, true).await
}

/// Stops showing the person typing in the room.
#[utoipa::path(
    delete,
    path = "/v1/chat/rooms/{room}/typing",
    tag = "chat",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room")),
    responses(
        (status = 204, description = "The person no longer shows as typing"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn stop_typing(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    typing(&state, &headers, &room, false).await
}

/// Where a stream has read up to.
struct Cursor {
    /// The highest revision sent.
    after: Revision,
    /// Who was last said to be typing.
    typing: Vec<AuthorName>,
    /// The last read asked who is typing, and nobody was and nothing had changed. The next one
    /// asks only for changes, which halves what a quiet room costs.
    skip_typing: u32,
    /// What the person acts in the room as.
    power: Rank,
}

/// How often a room where nothing happens is read: a message after a silence shows this late at
/// most, and the conversation it starts is read every second.
pub const QUIET_POLL: Duration = Duration::from_secs(2);
/// A read checks the session and the room, then reads what is new and what changed.
pub const RHYTHM: sse::Rhythm = sse::Rhythm {
    polls: sse::MAX_POLLS,
    active: sse::POLL,
    quiet: QUIET_POLL,
    queries: 4,
};
/// A stream nothing happens on lasts this long at least.
pub const SHORTEST_STREAM: Duration = Duration::from_secs(58);
/// While nothing happens, who is typing is read on every so many reads.
pub const TYPING_EVERY: u32 = 2;

/// What a stream sends from one read of the room. Each read checks the room's latest revision
/// and who is typing in one cheap step, and reads the changed messages only when there are some.
async fn read_room(
    chat: &StreamServices,
    cursor: &mut Cursor,
) -> Result<Option<Vec<RoomEvent>>, StoreError> {
    let (room, session) = (chat.room, &chat.session);
    let (viewer, now) = (session.owner, session.now());
    let simulated = match &chat.simulation {
        Some(simulation) => {
            simulation.tend(now).await;
            simulation.advance(room, now).await
        }
        None => Vec::new(),
    };
    let max_typing = (cursor.skip_typing == 0).then_some(MAX_TYPING);
    let activity = session
        .query(chat.store.activity(room, viewer, now, max_typing))
        .await?;
    let records = if activity.revision > cursor.after {
        let changed = MessageRange::Changed(cursor.after);
        session
            .query(chat.store.messages(room, viewer, changed, STREAM_BATCH))
            .await?
    } else {
        Vec::new()
    };
    cursor.after = records
        .iter()
        .map(|record| record.revision)
        .fold(cursor.after, Revision::max);
    let mut events: Vec<RoomEvent> = Vec::new();
    // The person's standing changed: before anything else is sent, whether they may still read.
    if records
        .iter()
        .any(|record| record.marker == Some(Marker::Standing) && record.author == viewer)
    {
        // Without a query to ask with, the stream ends and the next one asks as it opens.
        if session.budget.left() == 0 {
            return Ok(None);
        }
        let record = session
            .query(chat.store.accessible_room(room, viewer))
            .await?;
        let Some(record) = record else {
            return Ok(None);
        };
        events.push(RoomEvent::Standing {
            room: ChatRoom::new(record.clone(), viewer, session.role, now),
        });
        cursor.power = record.power(viewer, session.role, now);
    }
    events.extend(
        records
            .into_iter()
            .filter_map(|record| RoomEvent::change(record, viewer, cursor.power)),
    );
    // People keep their place in the list for as long as they type: real people in the order
    // they started, then simulated ones.
    let asked = activity.typists.is_some();
    let mut typing: Vec<AuthorName> = activity
        .typists
        .unwrap_or_default()
        .into_iter()
        .map(|typist| author_name(typist.name, &typist.account))
        .collect();
    // The simulation knows nobody's blocks; real typists were filtered as they were read.
    let blocked = if simulated.is_empty() {
        Vec::new()
    } else {
        session.query(chat.blocks.blocks(viewer)).await?
    };
    let hidden: Vec<AuthorName> = blocked
        .into_iter()
        .map(|person| author_name(person.name, &person.id))
        .collect();
    for name in simulated {
        if !typing.contains(&name) && !hidden.contains(&name) {
            typing.push(name);
        }
    }
    typing.truncate(MAX_TYPING as usize);
    if typing != cursor.typing {
        cursor.typing.clone_from(&typing);
        events.push(RoomEvent::Typing { people: typing });
    }
    cursor.skip_typing = if !events.is_empty() || !cursor.typing.is_empty() {
        0
    } else if asked {
        TYPING_EVERY - 1
    } else {
        cursor.skip_typing.saturating_sub(1)
    };
    Ok(Some(events))
}

/// What a stream needs once its request has returned.
struct StreamServices {
    store: Arc<dyn ChatStore>,
    blocks: Arc<dyn BlockStore>,
    simulation: Option<Arc<dyn ChatSimulation>>,
    room: RoomId,
    session: StreamSession,
}

/// Whether the stream may go on: its session is still live and the person can still open the
/// room (it was not deleted, and they did not sign out).
async fn still_allowed(chat: &StreamServices) -> Result<bool, StoreError> {
    let session = &chat.session;
    if !session.active().await? {
        return Ok(false);
    }
    let room = chat.store.accessible_room(chat.room, session.owner);
    Ok(session.query(room).await?.is_some())
}

/// Streams the room's changes after revision `after` as server-sent events, as they happen: new,
/// edited and reacted-to messages, deletions, and who else is typing. A room where nothing
/// happens is read every two seconds. The stream ends by itself after a minute or so, on a storage
/// error, at the session's expiry, at once when the person is removed or banned, or within fifteen seconds once the session ends or the person
/// can no longer open the room (it was deleted); clients reconnect at once from the last
/// revision.
#[utoipa::path(
    get,
    path = "/v1/chat/rooms/{room}/stream",
    tag = "chat",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room"), RoomStreamQuery),
    responses(
        (status = 200, description = "An event stream; each `data:` line is one RoomEvent", body = RoomEvent, content_type = "text/event-stream"),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn room_stream(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<RoomStreamQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let session = StreamSession::open(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let room = room_id(&room)?;
    let chat = state.chat()?;
    let record = session.query(chat.open_room(room, session.owner)).await?;
    let power = record.power(session.owner, session.role, session.now());
    let pacing = session.pacing(&chat.timer, RHYTHM);
    let services = Arc::new(StreamServices {
        store: chat.store.clone(),
        blocks: chat.blocks.clone(),
        simulation: chat.simulation.clone(),
        room,
        session,
    });
    let checks = services.clone();
    let allowed = move || {
        let chat = checks.clone();
        async move {
            still_allowed(&chat)
                .await
                .map_err(|error| unavailable(error).body())
        }
    };
    let read = move |mut cursor: Cursor| {
        let chat = services.clone();
        async move {
            let events = read_room(&chat, &mut cursor).await;
            (cursor, events.map_err(|error| unavailable(error).body()))
        }
    };
    let start = Cursor {
        after: query.after,
        typing: Vec::new(),
        skip_typing: 0,
        power,
    };
    let signals = sse::Signals {
        heartbeat: || RoomEvent::Heartbeat {},
        error: |error| RoomEvent::Error { error },
    };
    let events = sse::polling(pacing, start, signals, allowed, read);
    Ok(sse::response(events, sse::POLL_RETRY))
}

/// Removes join attempts older than their window and typing marks that ended. Run by the daily
/// cron.
pub async fn delete_stale(chat: &ChatServices, now: Timestamp) -> Result<(), StoreError> {
    chat.store
        .delete_stale(now - JOIN_ATTEMPT_RETENTION, now)
        .await?;
    chat.moderation
        .delete_stale(now - moderation::AUDIT_RETENTION, now)
        .await?;
    reports::expire(chat.reports.as_ref(), now).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_single_spaced_words_within_their_length() {
        assert_eq!(
            RoomName::parse("  Alpha   desk ").map(|name| name.0),
            Some("Alpha desk".into())
        );
        assert_eq!(RoomName::parse("Été 2026").unwrap().key(), "été 2026");
        for invalid in ["ab", "  a  ", "<script>", "room/1", "tab\tname!"] {
            assert!(RoomName::parse(invalid).is_none(), "{invalid:?}");
        }
        assert!(RoomName::parse(&"a".repeat(*ROOM_NAME_CHARS.end())).is_some());
        assert!(RoomName::parse(&"a".repeat(ROOM_NAME_CHARS.end() + 1)).is_none());
    }

    #[test]
    fn authors_without_a_username_get_a_name_no_username_can_take() {
        let account = AccountId::new();
        let name = author_name(None, &account);
        assert!(name.as_str().starts_with("Trader "));
        assert_eq!(author_name(None, &account), name);
        assert!(Username::parse(name.as_str()).is_none());
        assert!(name.as_str().len() <= Username::MAX_CHARS);
        // 48 bits of the id: a few thousand such accounts practically never share a name.
        assert_eq!(name.as_str().len(), "Trader ".len() + 12);
        assert_ne!(author_name(None, &AccountId::new()), name);
        let username = Username::parse("maya_chen").unwrap();
        assert_eq!(author_name(Some(username), &account).as_str(), "maya_chen");
    }

    fn keys(body: &str) -> Vec<String> {
        Mentions::of(body)
            .map(|mentions| mentions.keys)
            .unwrap_or_default()
    }

    #[test]
    fn mentions_are_usernames_after_an_at_sign_between_words() {
        assert_eq!(keys("@Maya_Chen gm, cc @bob."), ["maya_chen", "bob"]);
        assert_eq!(
            keys("(@ada) and @ADA again, @maya_chen"),
            ["ada", "maya_chen"]
        );
        // Inside a word, too short, too long, or running into other letters: not a mention.
        for body in [
            "mail bob@example.com",
            "@ab hi",
            &format!("@{}", "a".repeat(21)),
            "@adaé",
            "café@ada",
        ] {
            assert!(keys(body).is_empty(), "{body:?}");
        }
        assert_eq!(keys("@ada-b"), ["ada"]);
        assert_eq!(keys("@@ada"), ["ada"]);
        assert_eq!(keys(&format!("@{}", "a".repeat(20))), ["a".repeat(20)]);
        let many: Vec<String> = (0..15).map(|n| format!("@person_{n}")).collect();
        let mentions = Mentions::of(&many.join(" ")).unwrap();
        assert_eq!(mentions.keys.len(), MAX_MENTIONS);
        assert_eq!(mentions.keys[MAX_MENTIONS - 1], "person_9");
        assert!(Mentions::of("no one here").is_none());
    }

    fn ping_ids(body: &str) -> Vec<String> {
        parse_market_pings(body)
            .into_iter()
            .map(|id| id.as_str().to_owned())
            .collect()
    }

    #[test]
    fn market_pings_are_dollar_instrument_ids_at_word_boundaries() {
        assert_eq!(ping_ids("$BTC-PERP will improve right?"), ["BTC-PERP"]);
        assert_eq!(
            ping_ids("($BTC-PERP) vs $ETH-USDC, and $BTC-PERP again."),
            ["BTC-PERP", "ETH-USDC"]
        );
        assert_eq!(ping_ids("Check $S-PERP!"), ["S-PERP"]);
        for body in [
            "BTC is at $94,250",
            "$btc-perp lowercase",
            "$BTC no quote",
            "foo$BTC-PERP",
            "$$BTC-PERP",
            "$BTC-PERP-EXTRA",
            "$BTC-PERPfoo",
            "plain text without pings",
        ] {
            assert!(ping_ids(body).is_empty(), "{body:?}");
        }
        let many = "$BTC-PERP $ETH-PERP $SOL-PERP $XRP-PERP $DOGE-PERP $AVAX-PERP $LINK-PERP";
        let parsed = ping_ids(many);
        assert_eq!(parsed.len(), MAX_MARKET_PINGS);
        assert_eq!(parsed[MAX_MARKET_PINGS - 1], "DOGE-PERP");
    }

    #[test]
    fn mention_excerpts_are_one_line_within_the_limit() {
        assert_eq!(
            Mentions::of("  @ada   look\n\nhere\t now ")
                .unwrap()
                .excerpt,
            "@ada look here now"
        );
        let long = format!("@ada {}", "word ".repeat(60));
        let excerpt = Mentions::of(&long).unwrap().excerpt;
        assert_eq!(excerpt.chars().count(), MENTION_EXCERPT_CHARS);
        assert!(excerpt.ends_with("word…"), "{excerpt}");
        let exact = format!("@ada {}", "é".repeat(MENTION_EXCERPT_CHARS - 5));
        assert_eq!(Mentions::of(&exact).unwrap().excerpt, exact);
    }

    #[test]
    fn mention_excerpts_quote_room_pings_without_their_ids() {
        let room = "0b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d";
        assert_eq!(
            Mentions::of(&format!("@ada join <#{room}> and <#{room}>!"))
                .unwrap()
                .excerpt,
            "@ada join #room and #room!"
        );
        // Anything else that starts like a ping stays as written.
        assert_eq!(
            Mentions::of("@ada <#not-a-room> <# <#").unwrap().excerpt,
            "@ada <#not-a-room> <# <#"
        );
    }

    #[test]
    fn the_body_limit_holds_the_largest_valid_message() {
        let worst = serde_json::json!({ "body": "\u{1f}".repeat(MAX_MESSAGE_CHARS) });
        assert!(serde_json::to_vec(&worst).unwrap().len() <= MESSAGE_BODY_LIMIT_BYTES);
    }

    /// Utoipa needs literal limits, so the contract is checked against the constants here.
    #[test]
    fn the_contract_states_the_chat_limits() {
        let document = serde_json::to_value(crate::openapi()).unwrap();
        let schemas = &document["components"]["schemas"];
        assert_eq!(
            schemas["RoomDirectory"]["properties"]["rooms"]["maxItems"],
            MAX_LISTED_ROOMS
        );
        assert_eq!(
            schemas["RoomMessagePage"]["properties"]["messages"]["maxItems"],
            MESSAGE_PAGE
        );
        for name in ["RoomMessage", "RoomMessageRequest", "RoomMessageEdit"] {
            assert_eq!(
                schemas[name]["properties"]["body"]["maxLength"], MAX_MESSAGE_CHARS,
                "{name}"
            );
        }
        assert_eq!(schemas["RoomName"]["maxLength"], *ROOM_NAME_CHARS.end());
        assert_eq!(
            schemas["RoomMessage"]["properties"]["reactions"]["maxItems"],
            Reaction::ALL.len()
        );
        assert_eq!(
            schemas["RoomMessage"]["properties"]["pings"]["maxItems"],
            MAX_MARKET_PINGS
        );
        assert_eq!(
            schemas["RoomReply"]["properties"]["excerpt"]["maxLength"],
            REPLY_EXCERPT_CHARS
        );
        assert_eq!(
            schemas["RoomEvent"]["oneOf"]
                .as_array()
                .unwrap()
                .iter()
                .find_map(|event| event["properties"]["people"]["maxItems"].as_u64()),
            Some(u64::from(MAX_TYPING))
        );
        let names: Vec<serde_json::Value> = Reaction::ALL
            .iter()
            .map(|reaction| serde_json::to_value(reaction).unwrap())
            .collect();
        assert_eq!(
            names,
            Reaction::ALL
                .iter()
                .map(|reaction| serde_json::json!(reaction.as_str()))
                .collect::<Vec<_>>()
        );
        // Chat authors, typing lists and mentions share one name schema.
        assert_eq!(schemas["AuthorName"]["maxLength"], Username::MAX_CHARS);
        assert_eq!(
            schemas["ChatAuthor"]["properties"]["name"]["$ref"],
            "#/components/schemas/AuthorName"
        );
    }
}
