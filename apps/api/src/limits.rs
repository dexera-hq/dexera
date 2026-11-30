//! Every rate limit of the API, in one table ([`Limit`]), and the layer that applies them
//! ([ADR 0016]).
//!
//! Each route in `lib.rs` names its class when it is declared; one without a class does not
//! compile. The layer spends from the class's allowance before the handler runs, for the account
//! when its session is known here and for the visitor's network otherwise. Actions that can do
//! harm have a limit of their own on top, spent by their handler.
//!
//! Two mechanisms. *Memory* limits are token buckets in the isolate: they cost no storage and stop
//! floods, but every isolate counts on its own. *Exact* limits are counted by the D1 statement
//! that does the work, so parallel requests cannot pass one together; they guard what must be
//! exact. A memory limit never stops anyone it cannot name: without an account or an address the
//! request goes on to the exact limits.
//!
//! [ADR 0016]: ../../../docs/decisions/0016-rate-limits.md

use std::{
    collections::{HashMap, VecDeque},
    hash::Hash,
    pin::Pin,
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, AtomicI64, Ordering},
    },
    task::{Context, Poll},
    time::Duration,
};

use axum::{
    body::{Body, Bytes, HttpBody},
    extract::{MatchedPath, Request, State},
    http::StatusCode,
    middleware::Next,
    response::{IntoResponse, Response},
};
use futures_util::Stream;
use serde_json::{Value, json};
use strum::VariantArray;

use crate::{
    AppState, auth,
    auth::credentials::{ClientDigest, TokenDigest},
    clock::{Clock, Timestamp},
    error::ApiError,
    sse,
    store::AccountId,
};

const fn seconds(count: u64) -> Duration {
    Duration::from_secs(count)
}

const MINUTE: Duration = seconds(60);
const HOUR: Duration = seconds(60 * 60);

/// An allowance of `max`, refilled evenly over `per`: all of it may go at once, then it comes back
/// one at a time. Exact limits read it as at most `max` in any `per`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Quota {
    pub max: u32,
    pub per: Duration,
}

const fn quota(max: u32, per: Duration) -> Quota {
    Quota { max, per }
}

/// Where a limit is counted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mechanism {
    /// Token buckets in the isolate's memory.
    Memory,
    /// The D1 statement that does the work.
    Exact,
}

/// One row of the table.
#[derive(Debug, Clone, Copy)]
pub struct Rule {
    pub name: &'static str,
    pub mechanism: Mechanism,
    /// Every one must have room.
    pub quotas: &'static [Quota],
    /// What the person reads. It names no time: the response carries it and the page counts down.
    pub message: &'static str,
}

const SLOW_DOWN: &str = "You're going a little fast. Give it a moment.";

/// Every limit. The first ones are the classes routes choose from; the rest are actions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, VariantArray)]
pub enum Limit {
    Read,
    Asset,
    Stream,
    Write,
    Post,
    Expensive,
    Auth,
    Anonymous,
    /// Requests whose session this isolate has not seen yet, per network.
    Unverified,
    EmailCode,
    EmailCodeClient,
    PasswordLogin,
    PasswordClient,
    ChangeUsername,
    PostMessage,
    FindRoom,
    GuessRoomPassword,
    RepeatMessage,
    EditMessage,
    React,
    Typing,
    Mention,
    CreateRoom,
    SaveAlert,
    SaveWatchlists,
    SavePicture,
    AssistantReply,
    SignUp,
}

impl Limit {
    /// The table. The reason for each number is beside it.
    pub const fn rule(self) -> Rule {
        use Mechanism::{Exact, Memory};
        let (name, mechanism, quotas, message): (_, _, &'static [Quota], _) = match self {
            // A dashboard page reads about ten things and each open tab one every five seconds.
            // Twenty tabs restored at once and then left open stay under it.
            Self::Read => (
                "read",
                Memory,
                const { &[quota(240, seconds(30))] },
                SLOW_DOWN,
            ),
            // Pictures and logos: the market search can ask for a few hundred in one scroll, and
            // each is then cached for a day or for good.
            Self::Asset => (
                "asset",
                Memory,
                const { &[quota(1_000, seconds(50))] },
                SLOW_DOWN,
            ),
            // A tab holds at most three streams. Each ends by itself to stay within what one request
            // may read, so a tab opens up to four a minute; twenty tabs open eighty, restored at
            // once too, and stepping through markets with the arrow keys opens one a press.
            Self::Stream => (
                "stream",
                Memory,
                const { &[quota(240, MINUTE)] },
                "Live updates are catching up. They'll resume on their own.",
            ),
            // Clearing fifty notifications one by one, or setting up a trading day's alerts, is a
            // burst; hours of it are a script. The hourly part keeps one account's writes far from
            // D1's daily allowance.
            Self::Write => (
                "write",
                Memory,
                const { &[quota(120, MINUTE), quota(900, HOUR)] },
                SLOW_DOWN,
            ),
            // Everything said in a room: posts, edits, deletions, reactions, typing. A lively
            // minute is thirty messages, as many reactions, and a typing mark every three seconds.
            Self::Post => ("post", Memory, const { &[quota(180, MINUTE)] }, SLOW_DOWN),
            // Candles, portfolio statistics and assistant replies. Dragging a chart back through
            // years asks for a page each half second at most.
            Self::Expensive => (
                "expensive",
                Memory,
                const { &[quota(120, seconds(40))] },
                SLOW_DOWN,
            ),
            // Per network, where a whole office or a phone network's customers sign in together.
            Self::Auth => (
                "auth",
                Memory,
                const { &[quota(60, MINUTE)] },
                "Too many sign-in requests from your network.",
            ),
            // Per network, for what needs no session.
            Self::Anonymous => (
                "anonymous",
                Memory,
                const { &[quota(60, MINUTE)] },
                SLOW_DOWN,
            ),
            // Only the first requests of each session in each isolate count, so an office arriving
            // at nine fits; made up session tokens run out before they cost many D1 reads.
            Self::Unverified => (
                "unverified",
                Memory,
                const { &[quota(600, seconds(60))] },
                SLOW_DOWN,
            ),
            // Someone who lost a code asks again a few times (ADR 0005).
            Self::EmailCode => (
                "email_code",
                Exact,
                const { &[quota(5, HOUR)] },
                "Too many codes requested.",
            ),
            Self::EmailCodeClient => (
                "email_code_client",
                Exact,
                const { &[quota(20, HOUR)] },
                "Too many codes requested.",
            ),
            // Passwords are off (ADR 0012). Ten tries cover a forgotten password.
            Self::PasswordLogin => (
                "password_login",
                Exact,
                const { &[quota(10, seconds(15 * 60))] },
                "Too many sign-in attempts. An email code still works.",
            ),
            Self::PasswordClient => (
                "password_client",
                Exact,
                const { &[quota(30, seconds(15 * 60))] },
                "Too many sign-in attempts. An email code still works.",
            ),
            // A name is what people know someone by; choosing one takes a try or two (ADR 0014).
            Self::ChangeUsername => (
                "change_username",
                Exact,
                const { &[quota(5, HOUR)] },
                "You've changed your username too often.",
            ),
            // One message every two seconds for a whole minute, faster than people type.
            Self::PostMessage => (
                "post_message",
                Exact,
                const { &[quota(30, MINUTE)] },
                "You're sending messages quickly. Give the room a moment.",
            ),
            // Joining, or being told a name is taken. A mistyped password takes a few tries.
            Self::FindRoom => (
                "find_room",
                Exact,
                const { &[quota(10, seconds(15 * 60))] },
                "Too many attempts to join.",
            ),
            // From every account together, so spreading guesses gains nothing.
            Self::GuessRoomPassword => (
                "guess_room_password",
                Exact,
                const { &[quota(20, seconds(15 * 60))] },
                "Too many attempts to join.",
            ),
            // The same sentence a fourth time in a minute is spam; `chat` leaves short ones alone,
            // which people do repeat ("gm", an emoji).
            Self::RepeatMessage => (
                "repeat_message",
                Exact,
                const { &[quota(3, MINUTE)] },
                "You've already sent that a few times.",
            ),
            // Fixing typos. Each edit also rewrites the replies that quote it, so hours of edits
            // are bounded too.
            Self::EditMessage => (
                "edit_message",
                Memory,
                const { &[quota(30, MINUTE), quota(150, HOUR)] },
                "You're editing messages quickly. Give it a moment.",
            ),
            // One a second for a minute; the page sends a run of toggles as one.
            Self::React => (
                "react",
                Memory,
                const { &[quota(60, MINUTE)] },
                "You're reacting quickly. Give it a moment.",
            ),
            // A page renews its mark every three seconds, so three rooms typed in at once fit.
            Self::Typing => ("typing", Memory, const { &[quota(60, MINUTE)] }, SLOW_DOWN),
            // People mentioned, not messages: six messages mentioning ten each, then thirty people a
            // minute, so naming one person in every message of the fastest conversation fits.
            Self::Mention => (
                "mention",
                Memory,
                const { &[quota(60, seconds(120))] },
                "You've mentioned a lot of people. Give them a moment.",
            ),
            // Every room an account may own, twice over. Deleting and creating again is what stops.
            Self::CreateRoom => (
                "create_room",
                Memory,
                const { &[quota(40, HOUR)] },
                "You've created a lot of rooms.",
            ),
            // Each reads the market's price. Every alert an account may have, and then some, in one
            // go: far faster than the form can be filled.
            Self::SaveAlert => (
                "save_alert",
                Memory,
                const { &[quota(120, MINUTE), quota(400, HOUR)] },
                "You're changing alerts quickly. Give it a moment.",
            ),
            // Starring through a list of markets is about one a second.
            Self::SaveWatchlists => (
                "save_watchlists",
                Memory,
                const { &[quota(60, MINUTE), quota(400, HOUR)] },
                "You're changing watchlists quickly. Give it a moment.",
            ),
            // Trying pictures out, with undo. Each writes to R2.
            Self::SavePicture => (
                "save_picture",
                Memory,
                const { &[quota(20, seconds(10 * 60))] },
                "You've changed your picture a lot.",
            ),
            // A question every six seconds, and a whole burst of them first.
            Self::AssistantReply => (
                "assistant_reply",
                Memory,
                const { &[quota(20, seconds(120)), quota(200, HOUR)] },
                "That's a lot of questions at once. Give Era a moment.",
            ),
            // Per network and day. A workshop or an office signing up together fits; each account
            // also took an emailed code.
            Self::SignUp => (
                "sign_up",
                Exact,
                const { &[quota(30, crate::clock::DAY)] },
                "Too many new accounts from your network.",
            ),
        };
        Rule {
            name,
            mechanism,
            quotas,
            message,
        }
    }

    /// The only quota of an exact limit, for the statement that counts it.
    pub const fn exact(self) -> Quota {
        self.rule().quotas[0]
    }
}

/// How a route is limited. Every route has one: `api!` does not compile without it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Policy {
    Limited(Limit),
    /// Not limited, and why.
    Exempt(&'static str),
}

pub(crate) const READ: Policy = Policy::Limited(Limit::Read);
pub(crate) const ASSET: Policy = Policy::Limited(Limit::Asset);
pub(crate) const STREAM: Policy = Policy::Limited(Limit::Stream);
pub(crate) const WRITE: Policy = Policy::Limited(Limit::Write);
pub(crate) const POST: Policy = Policy::Limited(Limit::Post);
pub(crate) const EXPENSIVE: Policy = Policy::Limited(Limit::Expensive);
pub(crate) const AUTH: Policy = Policy::Limited(Limit::Auth);
pub(crate) const ANONYMOUS: Policy = Policy::Limited(Limit::Anonymous);

impl Policy {
    /// As the contract names it.
    pub fn name(self) -> &'static str {
        match self {
            Self::Limited(limit) => limit.rule().name,
            Self::Exempt(_) => "exempt",
        }
    }

    /// Whether the class belongs to the visitor's network whether or not they are signed in.
    const fn per_network(self) -> bool {
        matches!(self, AUTH | ANONYMOUS)
    }
}

/// The table as clients read it.
pub(crate) fn client_table() -> Value {
    let rows: serde_json::Map<String, Value> = Limit::VARIANTS
        .iter()
        .map(|limit| {
            let rule = limit.rule();
            let quotas: Vec<Value> = rule
                .quotas
                .iter()
                .map(|quota| json!({ "max": quota.max, "seconds": quota.per.as_secs() }))
                .collect();
            (rule.name.to_owned(), Value::from(quotas))
        })
        .collect();
    Value::Object(rows)
}

/// Who a memory limit counts.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Subject {
    Account(AccountId),
    /// The visitor's network, as a keyed digest; never the address.
    Client(ClientDigest),
    /// A session this isolate has not seen, when the request names no address.
    Token(TokenDigest),
}

/// The state of one allowance of one subject.
#[derive(Debug, Clone, Copy)]
struct Bucket {
    /// When the allowance is whole again, in Unix milliseconds. Everything a token bucket needs.
    full_at: f64,
    /// Refusals since the allowance was last whole.
    refused: u32,
    /// Refuses everything until then, once refusals show the wait is being ignored.
    blocked_until: i64,
    /// When a refusal last counted toward `refused`.
    counted_at: i64,
}

/// Refusals closer together than this count once: requests already on their way together are one
/// burst, not many ignored waits.
const BURST: Duration = Duration::from_millis(250);
/// Refusals before waits grow. Pages wait as told, so only a script gets here.
const PATIENCE: u32 = 30;
/// The first grown wait, doubled each further `PATIENCE` refusals.
const FIRST_BLOCK: Duration = seconds(30);
pub const MAX_BLOCK: Duration = seconds(10 * 60);

/// Entries each of the isolate's maps may hold.
const MAX_ENTRIES: usize = 8_192;

/// Streams of one route one account may hold open in an isolate: a dozen tabs and devices, and as
/// many closed moments ago. A stream whose reader left is only dropped at its next write, up to
/// fifteen seconds later (measured on workerd), so places come back late. Opening another ends the
/// one quiet for longest, else the oldest, so a person's newest page always works.
pub const MAX_STREAMS: usize = 24;
/// What the ended stream's page is told to wait, so tabs do not end each other in turn.
pub const STREAM_WAIT: Duration = seconds(20);
pub const STREAMS_MESSAGE: &str =
    "Dexera is open in many tabs, so this one paused its live updates.";

/// Streams end after ten minutes, so one silent for longer is certainly gone.
const STREAM_LIFE: Duration = seconds(11 * 60);

/// What the registry and an open stream share.
#[derive(Debug)]
struct Place {
    ended: AtomicBool,
    /// When the stream was last polled, in Unix milliseconds.
    polled_at: AtomicI64,
}

type Slots = HashMap<(AccountId, String), VecDeque<Arc<Place>>>;

/// The isolate's counters: what `Memory` limits have left, which account each session seen here
/// belongs to, and the streams open here.
#[derive(Default)]
pub struct Limiter {
    buckets: Mutex<HashMap<(Limit, usize, Subject), Bucket>>,
    sessions: Mutex<HashMap<TokenDigest, AccountId>>,
    streams: Arc<Mutex<Slots>>,
}

/// A panic elsewhere leaves counters usable: they only ever count.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Limiter {
    /// Spends `cost` of the subject's allowance, or says how long until that much is there.
    /// Nothing is spent on a refusal.
    pub fn spend(
        &self,
        limit: Limit,
        subject: &Subject,
        cost: u32,
        now: Timestamp,
    ) -> Result<(), Duration> {
        let quotas = limit.rule().quotas;
        let now_ms = now.unix_ms();
        let mut buckets = lock(&self.buckets);
        let mut next = Vec::with_capacity(quotas.len());
        let mut wait: Option<i64> = None;
        for (index, quota) in quotas.iter().enumerate() {
            let per = quota.per.as_millis() as f64;
            let key = (limit, index, subject.clone());
            let mut bucket = buckets.get(&key).copied().unwrap_or(Bucket {
                full_at: 0.0,
                refused: 0,
                blocked_until: 0,
                counted_at: 0,
            });
            let at = now_ms as f64;
            // A clock that went back must not turn a spent allowance into a long wait.
            bucket.full_at = bucket.full_at.clamp(at, at + per);
            bucket.blocked_until = bucket.blocked_until.min((now + MAX_BLOCK).unix_ms());
            if bucket.full_at <= at && bucket.blocked_until <= now_ms {
                bucket.refused = 0;
            }
            let full_at =
                bucket.full_at + per / f64::from(quota.max) * f64::from(cost.min(quota.max));
            // A thousandth of a millisecond forgives the rounding of many small additions.
            let short = (full_at - (at + per) - 1e-3).ceil().max(0.0) as i64;
            let blocked = bucket.blocked_until - now_ms;
            if short > 0 || blocked > 0 {
                let counts = now_ms.abs_diff(bucket.counted_at) >= BURST.as_millis() as u64;
                if counts {
                    bucket.refused = bucket.refused.saturating_add(1);
                    bucket.counted_at = now_ms;
                }
                // One visitor on a shared network must not lock the others out for longer.
                if counts
                    && bucket.refused % PATIENCE == 0
                    && !matches!(subject, Subject::Client(_))
                {
                    let block = FIRST_BLOCK
                        .saturating_mul(1 << (bucket.refused / PATIENCE - 1).min(10))
                        .min(MAX_BLOCK);
                    bucket.blocked_until = (now + block).unix_ms();
                }
                let remaining = short.max(bucket.blocked_until - now_ms);
                wait = Some(wait.map_or(remaining, |other| other.max(remaining)));
                next.push((key, bucket, bucket.full_at));
            } else {
                next.push((key, bucket, full_at));
            }
        }
        make_room(
            &mut buckets,
            quotas.len(),
            |bucket| (bucket.full_at as i64).max(bucket.blocked_until),
            now_ms,
        );
        for (key, mut bucket, full_at) in next {
            if wait.is_none() {
                bucket.full_at = full_at;
            }
            buckets.insert(key, bucket);
        }
        match wait {
            None => Ok(()),
            Some(wait) => Err(Duration::from_millis(
                u64::try_from(wait).unwrap_or(0).max(1),
            )),
        }
    }

    /// Remembers whose session this is, so its next requests count for the account.
    pub(crate) fn remember(&self, token: TokenDigest, account: AccountId) {
        let mut sessions = lock(&self.sessions);
        // Forgetting costs a request counted for the network instead.
        if sessions.len() >= MAX_ENTRIES && !sessions.contains_key(&token) {
            sessions.clear();
        }
        sessions.insert(token, account);
    }

    fn account(&self, token: &TokenDigest) -> Option<AccountId> {
        lock(&self.sessions).get(token).copied()
    }

    /// A place for a new stream, ending another of the account's on the same route past
    /// `MAX_STREAMS`.
    fn open_stream(&self, account: AccountId, route: &str, now: Timestamp) -> Slot {
        let place = Arc::new(Place {
            ended: AtomicBool::new(false),
            polled_at: AtomicI64::new(now.unix_ms()),
        });
        let key = (account, route.to_owned());
        let mut streams = lock(&self.streams);
        if streams.len() >= MAX_ENTRIES / 8 {
            let gone = (now - STREAM_LIFE).unix_ms();
            streams.retain(|_, open| {
                open.iter()
                    .any(|place| place.polled_at.load(Ordering::Relaxed) > gone)
            });
        }
        let open = streams.entry(key.clone()).or_default();
        while open.len() >= MAX_STREAMS {
            // Places are in the order they were opened, so a tie goes to the oldest.
            let quietest = open
                .iter()
                .enumerate()
                .min_by_key(|(_, place)| place.polled_at.load(Ordering::Relaxed))
                .map_or(0, |(index, _)| index);
            if let Some(replaced) = open.remove(quietest) {
                replaced.ended.store(true, Ordering::Relaxed);
                tracing::info!("stream_replaced");
            }
        }
        open.push_back(place.clone());
        Slot {
            streams: self.streams.clone(),
            key,
            place,
        }
    }
}

/// Keeps the map under `MAX_ENTRIES`: drops what has no effect any more, then the half that lapses
/// soonest, so a flood of new subjects cannot grow memory or forget the worst offenders.
fn make_room<K: Eq + Hash, V>(
    map: &mut HashMap<K, V>,
    adding: usize,
    lapses: impl Fn(&V) -> i64,
    now: i64,
) {
    if map.len() + adding <= MAX_ENTRIES {
        return;
    }
    map.retain(|_, value| lapses(value) > now);
    if map.len() + adding > MAX_ENTRIES / 2 {
        let mut ends: Vec<i64> = map.values().map(&lapses).collect();
        let middle = ends.len() / 2;
        let (_, median, _) = ends.select_nth_unstable(middle);
        let median = *median;
        // Ties at the middle fill what is left of the half that stays.
        let above = map.values().filter(|value| lapses(value) > median).count();
        let mut ties = (MAX_ENTRIES / 2).saturating_sub(above);
        map.retain(|_, value| {
            let end = lapses(value);
            let tie = end == median && ties > 0;
            ties -= usize::from(tie);
            end > median || tie
        });
    }
}

/// An open stream's place, given back when its body is dropped.
struct Slot {
    streams: Arc<Mutex<Slots>>,
    key: (AccountId, String),
    place: Arc<Place>,
}

impl Drop for Slot {
    fn drop(&mut self) {
        let mut streams = lock(&self.streams);
        if let Some(open) = streams.get_mut(&self.key) {
            open.retain(|other| !Arc::ptr_eq(other, &self.place));
            if open.is_empty() {
                streams.remove(&self.key);
            }
        }
    }
}

/// A stream's body that ends, with an error event saying why, once its place is taken. Streams
/// wake at least every second, so that is when it notices.
struct Replaceable {
    body: Option<Body>,
    slot: Slot,
    clock: Arc<dyn Clock>,
}

impl Stream for Replaceable {
    type Item = Result<Bytes, axum::Error>;

    fn poll_next(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let now = self.clock.now().unix_ms();
        self.slot.place.polled_at.store(now, Ordering::Relaxed);
        if self.slot.place.ended.load(Ordering::Relaxed) {
            return Poll::Ready(self.body.take().map(|_| {
                let error = ApiError::StreamReplaced {
                    retry_after: STREAM_WAIT,
                };
                let event = json!({ "type": "error", "error": error.body() });
                Ok(Bytes::from(format!("data: {event}\n\n")))
            }));
        }
        loop {
            let Some(body) = self.body.as_mut() else {
                return Poll::Ready(None);
            };
            return match Pin::new(body).poll_frame(context) {
                Poll::Pending => Poll::Pending,
                Poll::Ready(None) => Poll::Ready(None),
                Poll::Ready(Some(Err(error))) => Poll::Ready(Some(Err(error))),
                Poll::Ready(Some(Ok(frame))) => match frame.into_data() {
                    Ok(data) => Poll::Ready(Some(Ok(data))),
                    Err(_) => continue,
                },
            };
        }
    }
}

/// Spends from the route's class before its handler runs.
pub(crate) async fn enforce(
    State((state, policy)): State<(AppState, Policy)>,
    request: Request,
    next: Next,
) -> Response {
    let Policy::Limited(class) = policy else {
        return next.run(request).await;
    };
    // Without services no route that could do work is configured; each answers 503 itself.
    let Ok(services) = state.services() else {
        return next.run(request).await;
    };
    let now = services.clock.now();
    let client = auth::client_digest(services, request.headers()).map(Subject::Client);
    let token = auth::session_digest(request.headers());
    let account = token
        .as_ref()
        .and_then(|token| state.limiter.account(token));
    // An account is counted as itself. A session not seen here yet counts for its network, so
    // made up tokens cannot reach storage at speed.
    let counted = if policy.per_network() {
        client.map(|client| (class, client))
    } else {
        match (account, client, &token) {
            (Some(account), _, _) => Some((class, Subject::Account(account))),
            (None, Some(client), _) => Some((Limit::Unverified, client)),
            (None, None, Some(token)) => Some((class, Subject::Token(token.clone()))),
            (None, None, None) => None,
        }
    };
    if let Some((limit, subject)) = counted
        && let Err(retry_after) = state.limiter.spend(limit, &subject, 1, now)
    {
        tracing::warn!(limit = limit.rule().name, "rate_limited");
        return ApiError::RateLimited { limit, retry_after }.into_response();
    }
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map(|path| path.as_str().to_owned());
    let response = next.run(request).await;
    if class != Limit::Stream || response.status() != StatusCode::OK {
        return response;
    }
    // The handler authenticated the session, so its account is known now.
    let account = token.and_then(|token| state.limiter.account(&token));
    let (Some(account), Some(route)) = (account, route) else {
        return response;
    };
    let is_stream = response
        .headers()
        .get(axum::http::header::CONTENT_TYPE)
        .is_some_and(|value| value == sse::CONTENT_TYPE);
    if !is_stream {
        return response;
    }
    let slot = state
        .limiter
        .open_stream(account, &route, services.clock.now());
    let clock = services.clock.clone();
    response.map(|body| {
        Body::from_stream(Replaceable {
            body: Some(body),
            slot,
            clock,
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(ms: i64) -> Timestamp {
        Timestamp::from_unix_ms(1_800_000_000_000 + ms)
    }

    fn account() -> Subject {
        Subject::Account(AccountId::new())
    }

    fn admitted(limiter: &Limiter, limit: Limit, who: &Subject, tries: u32, now: Timestamp) -> u32 {
        (0..tries)
            .filter(|_| limiter.spend(limit, who, 1, now).is_ok())
            .count() as u32
    }

    #[test]
    fn every_memory_limit_allows_its_burst_then_refills_evenly_and_recovers() {
        for limit in Limit::VARIANTS {
            let rule = limit.rule();
            let tightest = rule.quotas.iter().map(|quota| quota.max).min().unwrap();
            let (limiter, who) = (Limiter::default(), account());
            assert_eq!(
                admitted(&limiter, *limit, &who, tightest + 5, at(0)),
                tightest
            );
            let wait = limiter.spend(*limit, &who, 1, at(0)).unwrap_err();
            let wait = i64::try_from(wait.as_millis()).unwrap();
            // Not a moment before what it said, and exactly then.
            assert!(
                limiter.spend(*limit, &who, 1, at(wait - 1)).is_err(),
                "{}",
                rule.name
            );
            assert!(
                limiter.spend(*limit, &who, 1, at(wait)).is_ok(),
                "{}",
                rule.name
            );
            // Whole again after the longest period.
            let per = rule.quotas.iter().map(|quota| quota.per).max().unwrap();
            let later = at(wait) + per + seconds(1);
            assert_eq!(
                admitted(&limiter, *limit, &who, tightest + 1, later),
                tightest
            );
        }
    }

    #[test]
    fn subjects_and_limits_never_share_an_allowance() {
        let limiter = Limiter::default();
        let (alice, bob) = (account(), account());
        admitted(&limiter, Limit::Read, &alice, 1_000, at(0));
        assert!(limiter.spend(Limit::Read, &alice, 1, at(0)).is_err());
        assert!(limiter.spend(Limit::Read, &bob, 1, at(0)).is_ok());
        assert!(limiter.spend(Limit::Write, &alice, 1, at(0)).is_ok());
    }

    #[test]
    fn a_refusal_spends_nothing_of_any_quota() {
        // Write has a minute and an hour quota; trying again while refused by the first must not
        // eat the second.
        let (limiter, who) = (Limiter::default(), account());
        admitted(&limiter, Limit::Write, &who, 120, at(0));
        admitted(&limiter, Limit::Write, &who, 5, at(0));
        let later = at(0) + MINUTE;
        assert_eq!(admitted(&limiter, Limit::Write, &who, 121, later), 120);
    }

    #[test]
    fn the_hourly_quota_holds_below_the_burst_rate() {
        let (limiter, who) = (Limiter::default(), account());
        let total: u32 = (0..60)
            .map(|minute| admitted(&limiter, Limit::Write, &who, 120, at(minute * 60_000)))
            .sum();
        assert!(total <= 900 + 900, "{total}");
        assert!(total < 60 * 120);
    }

    #[test]
    fn ignoring_the_wait_makes_it_grow_up_to_a_cap_and_it_ends() {
        let (limiter, who) = (Limiter::default(), account());
        admitted(&limiter, Limit::Read, &who, 240, at(0));
        let first = limiter.spend(Limit::Read, &who, 1, at(0)).unwrap_err();
        assert!(first < seconds(1));
        let mut longest = first;
        // However many arrive together, they are one burst.
        for _ in 0..2_000 {
            longest = longest.max(limiter.spend(Limit::Read, &who, 1, at(0)).unwrap_err());
        }
        assert!(longest < seconds(1));
        // A script that keeps asking faster than it refills waits ever longer.
        let mut now = at(0);
        for _ in 0..20_000 {
            now = now + BURST;
            for _ in 0..4 {
                if let Err(wait) = limiter.spend(Limit::Read, &who, 1, now) {
                    longest = longest.max(wait);
                }
            }
        }
        assert_eq!(longest, MAX_BLOCK);
        // It ends.
        let over = now + MAX_BLOCK;
        assert!(limiter.spend(Limit::Read, &who, 1, over).is_ok());
        // The other classes were never affected.
        assert!(limiter.spend(Limit::Write, &who, 1, at(0)).is_ok());
    }

    #[test]
    fn a_shared_network_is_never_blocked_for_longer_than_its_refill() {
        let secret = crate::config::AuthSecret::parse(Some(&"s".repeat(32))).unwrap();
        let office = Subject::Client(ClientDigest::new(&secret, "203.0.113.9").unwrap());
        let limiter = Limiter::default();
        for _ in 0..5_000 {
            if let Err(wait) = limiter.spend(Limit::Auth, &office, 1, at(0)) {
                assert!(wait <= seconds(1));
            }
        }
    }

    #[test]
    fn a_clock_that_jumps_back_waits_one_period_at_most() {
        let (limiter, who) = (Limiter::default(), account());
        let future = at(0) + seconds(30 * 24 * 60 * 60);
        admitted(&limiter, Limit::Read, &who, 240, future);
        let wait = limiter.spend(Limit::Read, &who, 1, at(0)).unwrap_err();
        assert!(wait <= seconds(30), "{wait:?}");
    }

    #[test]
    fn memory_is_bounded_and_keeps_the_worst_offenders() {
        let (limiter, abuser) = (Limiter::default(), account());
        admitted(&limiter, Limit::Read, &abuser, 240, at(0));
        for _ in 0..MAX_ENTRIES * 3 {
            let _ = limiter.spend(Limit::Read, &account(), 1, at(0));
        }
        assert!(lock(&limiter.buckets).len() <= MAX_ENTRIES);
        assert!(limiter.spend(Limit::Read, &abuser, 1, at(0)).is_err());
    }

    #[test]
    fn parallel_requests_share_one_allowance() {
        let (limiter, who) = (Limiter::default(), account());
        let allowed: u32 = std::thread::scope(|scope| {
            let threads: Vec<_> = (0..8)
                .map(|_| scope.spawn(|| admitted(&limiter, Limit::Read, &who, 200, at(0))))
                .collect();
            threads
                .into_iter()
                .map(|thread| thread.join().unwrap())
                .sum()
        });
        assert_eq!(allowed, 240);
    }

    #[test]
    fn names_are_unique_and_messages_name_no_time() {
        let mut names = std::collections::HashSet::new();
        for limit in Limit::VARIANTS {
            let rule = limit.rule();
            assert!(names.insert(rule.name));
            assert!(
                !rule.message.chars().any(|c| c.is_ascii_digit()),
                "{}",
                rule.name
            );
            assert!(rule.mechanism == Mechanism::Memory || rule.quotas.len() == 1);
        }
    }
}
