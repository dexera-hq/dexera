//! The table: every rate limit, with the reason for its numbers beside them.

use std::time::Duration;

use serde_json::{Map, Value, json};
use strum::VariantArray;

use super::seconds;
use crate::{clock::DAY, error::ApiError};

const MINUTE: Duration = seconds(60);
const HOUR: Duration = seconds(60 * 60);

/// An allowance of `max` in `per`. A memory limit refills it evenly: all of it may go at once, then
/// it comes back one at a time. An exact limit admits at most `max` in any `per`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Quota {
    pub max: u32,
    pub per: Duration,
}

const fn quota(max: u32, per: Duration) -> Quota {
    Quota { max, per }
}

/// One row of the table.
#[derive(Debug, Clone, Copy)]
pub struct Rule {
    pub name: &'static str,
    /// Every one must have room. An exact limit has one.
    pub quotas: &'static [Quota],
    /// What the person reads. It names no time: the response carries it and the page counts down.
    pub message: &'static str,
}

const fn rule(name: &'static str, quotas: &'static [Quota], message: &'static str) -> Rule {
    Rule {
        name,
        quotas,
        message,
    }
}

const SLOW_DOWN: &str = "You're going a little fast. Give it a moment.";

/// What a route costs. Every route names one, or why it has none (`Policy`). Counted in memory.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, VariantArray)]
pub enum Class {
    Read,
    Asset,
    Stream,
    Write,
    Post,
    Expensive,
    Auth,
    Anonymous,
}

impl Class {
    pub const fn rule(self) -> Rule {
        match self {
            // A dashboard page reads about ten things. Twenty tabs restored at once stay under it.
            Self::Read => rule("read", const { &[quota(240, seconds(30))] }, SLOW_DOWN),
            // Pictures and logos: the market search can ask for a few hundred in one scroll, and
            // each is then cached for a day or for good.
            Self::Asset => rule("asset", const { &[quota(1_000, seconds(50))] }, SLOW_DOWN),
            // A tab holds at most three streams. Each ends by itself to stay within what one request
            // may read, so a tab opens up to four a minute; twenty tabs open eighty, restored at
            // once too, and stepping through markets with the arrow keys opens one a press.
            Self::Stream => rule(
                "stream",
                const { &[quota(240, MINUTE)] },
                "Live updates are catching up. They'll resume on their own.",
            ),
            // Clearing fifty notifications one by one, or setting up a trading day's alerts, is a
            // burst; hours of it are a script. The hourly part keeps one account's writes far from
            // D1's daily allowance.
            Self::Write => rule(
                "write",
                const { &[quota(120, MINUTE), quota(900, HOUR)] },
                SLOW_DOWN,
            ),
            // Everything said in a room: posts, edits, deletions, reactions, typing. A lively
            // minute is thirty messages, as many reactions, and a typing mark every three seconds.
            Self::Post => rule("post", const { &[quota(180, MINUTE)] }, SLOW_DOWN),
            // Candles, portfolio statistics and assistant replies. Dragging a chart back through
            // years asks for a page each half second at most.
            Self::Expensive => rule("expensive", const { &[quota(120, seconds(40))] }, SLOW_DOWN),
            // Per network, where a whole office or a phone network's customers sign in together.
            Self::Auth => rule(
                "auth",
                const { &[quota(60, MINUTE)] },
                "Too many sign-in requests from your network.",
            ),
            // Per network, for what needs no session.
            Self::Anonymous => rule("anonymous", const { &[quota(60, MINUTE)] }, SLOW_DOWN),
        }
    }

    /// Whether it belongs to the visitor's network whether or not they are signed in.
    pub(super) const fn per_network(self) -> bool {
        matches!(self, Self::Auth | Self::Anonymous)
    }
}

/// What can be done too often within its route's class. Counted in memory, spent by the code that
/// does it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, VariantArray)]
pub enum Action {
    /// A request whose session this isolate has not seen yet, per network.
    Unverified,
    EditMessage,
    React,
    Typing,
    Mention,
    CreateRoom,
    SaveAlert,
    SaveWatchlists,
    SavePicture,
    AssistantReply,
    Moderate,
    Membership,
    Block,
    SyncWallets,
    Replay,
    ReplayWindow,
    ReplayChart,
}

impl Action {
    pub const fn rule(self) -> Rule {
        match self {
            // Four additional chart scales per replay. Each reads at most 96 completed bars
            // and 23 hourly bars. The tab keeps those bars as the replay advances.
            Self::ReplayChart => rule(
                "replay_chart",
                const { &[quota(12, MINUTE), quota(120, HOUR)] },
                "You changed chart intervals several times. Give it a moment.",
            ),
            // A cold window reads at most 300 candles and one short funding page. Repeated
            // steps on that public window use the isolate cache.
            Self::ReplayWindow => rule(
                "replay_window",
                const { &[quota(8, MINUTE), quota(80, HOUR)] },
                "You opened several historical windows. Give it a moment.",
            ),
            // Two steps a second in a burst, with an hourly ceiling on private ledger reads.
            Self::Replay => rule(
                "replay",
                const { &[quota(120, MINUTE), quota(900, HOUR)] },
                "Replay is catching up. Give it a moment.",
            ),
            // Only the first requests of each session in each isolate count, so an office arriving
            // at nine fits; made up session tokens run out before they cost many D1 reads.
            Self::Unverified => rule(
                "unverified",
                const { &[quota(600, seconds(60))] },
                SLOW_DOWN,
            ),
            // Fixing typos. Each edit also rewrites the replies that quote it, so hours of edits
            // are bounded too.
            Self::EditMessage => rule(
                "edit_message",
                const { &[quota(30, MINUTE), quota(150, HOUR)] },
                "You're editing messages quickly. Give it a moment.",
            ),
            // One a second for a minute; the page sends a run of toggles as one.
            Self::React => rule(
                "react",
                const { &[quota(60, MINUTE)] },
                "You're reacting quickly. Give it a moment.",
            ),
            // A page renews its mark every three seconds, so three rooms typed in at once fit.
            Self::Typing => rule("typing", const { &[quota(60, MINUTE)] }, SLOW_DOWN),
            // People mentioned, not messages: six messages mentioning ten each, then thirty people a
            // minute, so naming one person in every message of the fastest conversation fits.
            Self::Mention => rule(
                "mention",
                const { &[quota(60, seconds(120))] },
                "You've mentioned a lot of people. Give them a moment.",
            ),
            // Every room an account may own, twice over. Deleting and creating again is what stops.
            Self::CreateRoom => rule(
                "create_room",
                const { &[quota(40, HOUR)] },
                "You've created a lot of rooms.",
            ),
            // Each reads the market's price. Every alert an account may have, and then some, in one
            // go: far faster than the form can be filled.
            Self::SaveAlert => rule(
                "save_alert",
                const { &[quota(120, MINUTE), quota(400, HOUR)] },
                "You're changing alerts quickly. Give it a moment.",
            ),
            // Starring through a list of markets is about one a second.
            Self::SaveWatchlists => rule(
                "save_watchlists",
                const { &[quota(60, MINUTE), quota(400, HOUR)] },
                "You're changing watchlists quickly. Give it a moment.",
            ),
            // Trying pictures out, with undo. Each writes to R2.
            Self::SavePicture => rule(
                "save_picture",
                const { &[quota(20, seconds(10 * 60))] },
                "You've changed your picture a lot.",
            ),
            // A question every six seconds, and a whole burst of them first.
            Self::AssistantReply => rule(
                "assistant_reply",
                const { &[quota(20, seconds(120)), quota(200, HOUR)] },
                "That's a lot of questions at once. Give Era a moment.",
            ),
            // Clearing a raid: one a second for a minute. Each writes about a dozen rows, so hours
            // of banning and letting back in are bounded too.
            Self::Moderate => rule(
                "moderate",
                const { &[quota(60, MINUTE), quota(300, HOUR)] },
                "You're moderating quickly. Give it a moment.",
            ),
            // Leaving rooms and coming back.
            Self::Membership => rule(
                "membership",
                const { &[quota(20, MINUTE), quota(100, HOUR)] },
                "You're coming and going a lot. Give it a moment.",
            ),
            // Each block and its undo writes a row. More than anyone clears out in an evening.
            Self::Block => rule(
                "block",
                const { &[quota(30, MINUTE), quota(100, HOUR)] },
                "You're blocking and unblocking a lot. Give it a moment.",
            ),
            // A first read goes step after step; a page refreshes a few wallets at once.
            Self::SyncWallets => rule(
                "sync_wallets",
                const { &[quota(60, MINUTE)] },
                "Your wallets are updating. Give it a moment.",
            ),
        }
    }
}

/// What must not be passed, even by parallel requests. Counted by the statement that does the work.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, VariantArray)]
pub enum Exact {
    ResendCode,
    EmailCode,
    EmailCodeClient,
    PasswordLogin,
    PasswordClient,
    ChangeUsername,
    ChangePassword,
    PostMessage,
    RepeatMessage,
    FindRoom,
    GuessRoomPassword,
    SignUp,
    FileReport,
    ProveWallet,
    SyncWallet,
}

impl Exact {
    pub const fn rule(self) -> Rule {
        match self {
            // Mail takes a moment to arrive; a second code before it would cancel the first.
            Self::ResendCode => rule(
                "resend_code",
                const { &[quota(1, seconds(30))] },
                "We just sent you a code.",
            ),
            // Someone who lost a code asks again a few times (ADR 0005).
            Self::EmailCode => rule(
                "email_code",
                const { &[quota(5, HOUR)] },
                "Too many codes requested.",
            ),
            // An office asking at once (ADR 0005).
            Self::EmailCodeClient => rule(
                "email_code_client",
                const { &[quota(20, HOUR)] },
                "Too many codes requested.",
            ),
            // Ten tries cover a forgotten password (ADR 0008).
            Self::PasswordLogin => rule(
                "password_login",
                const { &[quota(10, seconds(15 * 60))] },
                "Too many sign-in attempts. An email code still works.",
            ),
            // An office mistyping at once.
            Self::PasswordClient => rule(
                "password_client",
                const { &[quota(30, seconds(15 * 60))] },
                "Too many sign-in attempts. An email code still works.",
            ),
            // A name is what people know someone by; choosing one takes a try or two (ADR 0014).
            Self::ChangeUsername => rule(
                "change_username",
                const { &[quota(5, HOUR)] },
                "You've changed your username too often.",
            ),
            // Per account. Each try hashes once or twice, and a code proof also spends one of the
            // code's five guesses. Ten cover typing the current password wrong and a code or two.
            Self::ChangePassword => rule(
                "change_password",
                const { &[quota(10, seconds(15 * 60))] },
                "Too many tries to change your password.",
            ),
            // One message every two seconds for a whole minute, faster than people type.
            Self::PostMessage => rule(
                "post_message",
                const { &[quota(30, MINUTE)] },
                "You're sending messages quickly. Give the room a moment.",
            ),
            // The same sentence a fourth time in a minute is spam; `chat` leaves short ones alone,
            // which people do repeat ("gm", an emoji).
            Self::RepeatMessage => rule(
                "repeat_message",
                const { &[quota(3, MINUTE)] },
                "You've already sent that a few times.",
            ),
            // Joining, or being told a name is taken. A mistyped password takes a few tries.
            Self::FindRoom => rule(
                "find_room",
                const { &[quota(10, seconds(15 * 60))] },
                "Too many attempts to join.",
            ),
            // From every account together, so spreading guesses gains nothing.
            Self::GuessRoomPassword => rule(
                "guess_room_password",
                const { &[quota(20, seconds(15 * 60))] },
                "Too many attempts to join.",
            ),
            // Per network and day. A workshop or an office signing up together fits; each account
            // also took an emailed code.
            Self::SignUp => rule(
                "sign_up",
                const { &[quota(30, DAY)] },
                "Too many new accounts from your network.",
            ),
            // Reporting a raid takes a handful; reporting everything someone says drowns the queue.
            // Every report of one thing joins one row of it.
            Self::FileReport => rule(
                "file_report",
                const { &[quota(10, HOUR)] },
                "You've reported a lot. What you reported is being looked at.",
            ),
            // Every wallet an account may have, with a few rejections and wrong accounts each.
            Self::ProveWallet => rule(
                "prove_wallet",
                const { &[quota(20, HOUR)] },
                "You've tried to connect wallets many times.",
            ),
            // Each writes two rows. Five wallets in view for ten hours, refreshed every five
            // minutes, or the first read of several long histories.
            Self::SyncWallet => rule(
                "sync_wallet",
                const { &[quota(600, DAY)] },
                "Your wallets have been updated many times today.",
            ),
        }
    }

    pub const fn quota(self) -> Quota {
        self.rule().quotas[0]
    }
}

/// Any limit, by how it is counted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Limit {
    Class(Class),
    Action(Action),
    Exact(Exact),
}

impl From<Class> for Limit {
    fn from(class: Class) -> Self {
        Self::Class(class)
    }
}

impl From<Action> for Limit {
    fn from(action: Action) -> Self {
        Self::Action(action)
    }
}

impl From<Exact> for Limit {
    fn from(exact: Exact) -> Self {
        Self::Exact(exact)
    }
}

impl Limit {
    pub const fn rule(self) -> Rule {
        match self {
            Self::Class(class) => class.rule(),
            Self::Action(action) => action.rule(),
            Self::Exact(exact) => exact.rule(),
        }
    }

    pub fn all() -> impl Iterator<Item = Self> {
        let classes = Class::VARIANTS.iter().copied().map(Self::from);
        let actions = Action::VARIANTS.iter().copied().map(Self::from);
        let exact = Exact::VARIANTS.iter().copied().map(Self::from);
        classes.chain(actions).chain(exact)
    }

    /// The refusal, logged here and nowhere else.
    pub(crate) fn refusal(self, retry_after: Duration) -> ApiError {
        tracing::warn!(limit = self.rule().name, "rate_limited");
        ApiError::RateLimited {
            limit: self,
            retry_after,
        }
    }
}

/// The table as clients read it.
pub(crate) fn client_table() -> Value {
    let rows: Map<String, Value> = Limit::all()
        .map(|limit| {
            let Rule {
                name,
                quotas,
                message,
            } = limit.rule();
            let quotas: Vec<Value> = quotas
                .iter()
                .map(|quota| json!({ "max": quota.max, "seconds": quota.per.as_secs() }))
                .collect();
            (
                name.to_owned(),
                json!({ "message": message, "quotas": quotas }),
            )
        })
        .collect();
    Value::Object(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_unique_and_messages_name_no_time() {
        let mut names = std::collections::HashSet::new();
        for limit in Limit::all() {
            let rule = limit.rule();
            assert!(names.insert(rule.name));
            assert!(
                !rule.message.chars().any(|c| c.is_ascii_digit()),
                "{}",
                rule.name
            );
            assert!(!rule.quotas.is_empty());
            if matches!(limit, Limit::Exact(_)) {
                assert_eq!(rule.quotas.len(), 1);
            }
        }
    }
}
