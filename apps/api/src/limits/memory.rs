//! Limits counted in the isolate: token buckets, and whose session each token is.

use std::{
    collections::HashMap,
    hash::Hash,
    sync::{Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use super::{Action, Class, Limit, Rule, seconds, streams::Streams};
use crate::{
    auth::credentials::{ClientDigest, TokenDigest},
    clock::Timestamp,
    store::AccountId,
};

/// A limit counted in memory. Exact limits are not: they have no place to be spent here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Memory {
    Class(Class),
    Action(Action),
}

impl From<Class> for Memory {
    fn from(class: Class) -> Self {
        Self::Class(class)
    }
}

impl From<Action> for Memory {
    fn from(action: Action) -> Self {
        Self::Action(action)
    }
}

impl From<Memory> for Limit {
    fn from(limit: Memory) -> Self {
        match limit {
            Memory::Class(class) => Self::Class(class),
            Memory::Action(action) => Self::Action(action),
        }
    }
}

impl Memory {
    const fn rule(self) -> Rule {
        match self {
            Self::Class(class) => class.rule(),
            Self::Action(action) => action.rule(),
        }
    }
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
#[derive(Debug, Clone, Copy, Default)]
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
pub(super) const MAX_ENTRIES: usize = 8_192;

/// The isolate's counters: what memory limits have left, which account each session seen here
/// belongs to, and the streams open here.
#[derive(Default)]
pub struct Limiter {
    buckets: Mutex<HashMap<(Memory, usize, Subject), Bucket>>,
    sessions: Mutex<HashMap<TokenDigest, AccountId>>,
    pub(super) streams: Streams,
}

/// A panic elsewhere leaves counters usable: they only ever count.
pub(super) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Limiter {
    /// Spends `cost` of the subject's allowance, or says how long until that much is there.
    /// Nothing is spent on a refusal.
    pub fn spend(
        &self,
        limit: impl Into<Memory>,
        subject: &Subject,
        cost: u32,
        now: Timestamp,
    ) -> Result<(), Duration> {
        let limit = limit.into();
        let quotas = limit.rule().quotas;
        let now_ms = now.unix_ms();
        let mut buckets = lock(&self.buckets);
        let mut next = Vec::with_capacity(quotas.len());
        let mut wait: Option<i64> = None;
        for (index, quota) in quotas.iter().enumerate() {
            let per = quota.per.as_millis() as f64;
            let key = (limit, index, subject.clone());
            let mut bucket = buckets.get(&key).copied().unwrap_or_default();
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

    pub(super) fn account(&self, token: &TokenDigest) -> Option<AccountId> {
        lock(&self.sessions).get(token).copied()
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

#[cfg(test)]
mod tests {
    use strum::VariantArray;

    use super::*;

    const MINUTE: Duration = seconds(60);

    fn at(ms: i64) -> Timestamp {
        Timestamp::from_unix_ms(1_800_000_000_000 + ms)
    }

    fn account() -> Subject {
        Subject::Account(AccountId::new())
    }

    fn admitted(
        limiter: &Limiter,
        limit: impl Into<Memory> + Copy,
        who: &Subject,
        tries: u32,
        now: Timestamp,
    ) -> u32 {
        (0..tries)
            .filter(|_| limiter.spend(limit, who, 1, now).is_ok())
            .count() as u32
    }

    #[test]
    fn every_memory_limit_allows_its_burst_then_refills_evenly_and_recovers() {
        let classes = Class::VARIANTS.iter().copied().map(Memory::from);
        let actions = Action::VARIANTS.iter().copied().map(Memory::from);
        for limit in classes.chain(actions) {
            let rule = limit.rule();
            let tightest = rule.quotas.iter().map(|quota| quota.max).min().unwrap();
            let (limiter, who) = (Limiter::default(), account());
            assert_eq!(
                admitted(&limiter, limit, &who, tightest + 5, at(0)),
                tightest
            );
            let wait = limiter.spend(limit, &who, 1, at(0)).unwrap_err();
            let wait = i64::try_from(wait.as_millis()).unwrap();
            // Not a moment before what it said, and exactly then.
            assert!(
                limiter.spend(limit, &who, 1, at(wait - 1)).is_err(),
                "{}",
                rule.name
            );
            assert!(
                limiter.spend(limit, &who, 1, at(wait)).is_ok(),
                "{}",
                rule.name
            );
            // Whole again after the longest period.
            let per = rule.quotas.iter().map(|quota| quota.per).max().unwrap();
            let later = at(wait) + per + seconds(1);
            assert_eq!(
                admitted(&limiter, limit, &who, tightest + 1, later),
                tightest
            );
        }
    }

    #[test]
    fn subjects_and_limits_never_share_an_allowance() {
        let limiter = Limiter::default();
        let (alice, bob) = (account(), account());
        admitted(&limiter, Class::Read, &alice, 1_000, at(0));
        assert!(limiter.spend(Class::Read, &alice, 1, at(0)).is_err());
        assert!(limiter.spend(Class::Read, &bob, 1, at(0)).is_ok());
        assert!(limiter.spend(Class::Write, &alice, 1, at(0)).is_ok());
    }

    #[test]
    fn a_refusal_spends_nothing_of_any_quota() {
        // Write has a minute and an hour quota; trying again while refused by the first must not
        // eat the second.
        let (limiter, who) = (Limiter::default(), account());
        admitted(&limiter, Class::Write, &who, 120, at(0));
        admitted(&limiter, Class::Write, &who, 5, at(0));
        let later = at(0) + MINUTE;
        assert_eq!(admitted(&limiter, Class::Write, &who, 121, later), 120);
    }

    #[test]
    fn the_hourly_quota_holds_below_the_burst_rate() {
        let (limiter, who) = (Limiter::default(), account());
        let total: u32 = (0..60)
            .map(|minute| admitted(&limiter, Class::Write, &who, 120, at(minute * 60_000)))
            .sum();
        assert!(total <= 900 + 900, "{total}");
        assert!(total < 60 * 120);
    }

    #[test]
    fn ignoring_the_wait_makes_it_grow_up_to_a_cap_and_it_ends() {
        let (limiter, who) = (Limiter::default(), account());
        admitted(&limiter, Class::Read, &who, 240, at(0));
        let first = limiter.spend(Class::Read, &who, 1, at(0)).unwrap_err();
        assert!(first < seconds(1));
        let mut longest = first;
        // However many arrive together, they are one burst.
        for _ in 0..2_000 {
            longest = longest.max(limiter.spend(Class::Read, &who, 1, at(0)).unwrap_err());
        }
        assert!(longest < seconds(1));
        // A script that keeps asking faster than it refills waits ever longer.
        let mut now = at(0);
        for _ in 0..20_000 {
            now = now + BURST;
            for _ in 0..4 {
                if let Err(wait) = limiter.spend(Class::Read, &who, 1, now) {
                    longest = longest.max(wait);
                }
            }
        }
        assert_eq!(longest, MAX_BLOCK);
        // It ends.
        let over = now + MAX_BLOCK;
        assert!(limiter.spend(Class::Read, &who, 1, over).is_ok());
        // The other classes were never affected.
        assert!(limiter.spend(Class::Write, &who, 1, at(0)).is_ok());
    }

    #[test]
    fn a_shared_network_is_never_blocked_for_longer_than_its_refill() {
        let secret = crate::config::AuthSecret::parse(Some(&"s".repeat(32))).unwrap();
        let office = Subject::Client(ClientDigest::new(&secret, "203.0.113.9").unwrap());
        let limiter = Limiter::default();
        for _ in 0..5_000 {
            if let Err(wait) = limiter.spend(Class::Auth, &office, 1, at(0)) {
                assert!(wait <= seconds(1));
            }
        }
    }

    #[test]
    fn a_clock_that_jumps_back_waits_one_period_at_most() {
        let (limiter, who) = (Limiter::default(), account());
        let future = at(0) + seconds(30 * 24 * 60 * 60);
        admitted(&limiter, Class::Read, &who, 240, future);
        let wait = limiter.spend(Class::Read, &who, 1, at(0)).unwrap_err();
        assert!(wait <= seconds(30), "{wait:?}");
    }

    #[test]
    fn memory_is_bounded_and_keeps_the_worst_offenders() {
        let (limiter, abuser) = (Limiter::default(), account());
        admitted(&limiter, Class::Read, &abuser, 240, at(0));
        for _ in 0..MAX_ENTRIES * 3 {
            let _ = limiter.spend(Class::Read, &account(), 1, at(0));
        }
        assert!(lock(&limiter.buckets).len() <= MAX_ENTRIES);
        assert!(limiter.spend(Class::Read, &abuser, 1, at(0)).is_err());
    }

    #[test]
    fn parallel_requests_share_one_allowance() {
        let (limiter, who) = (Limiter::default(), account());
        let allowed: u32 = std::thread::scope(|scope| {
            let threads: Vec<_> = (0..8)
                .map(|_| scope.spawn(|| admitted(&limiter, Class::Read, &who, 200, at(0))))
                .collect();
            threads
                .into_iter()
                .map(|thread| thread.join().unwrap())
                .sum()
        });
        assert_eq!(allowed, 240);
    }
}
