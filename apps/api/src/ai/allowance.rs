//! How many model calls a run may make: the day's allowance, paced over the day and counted in a
//! ledger (`budget::Ledger::ModelCalls`, ADR 0022's `write_budget` table), so Dexera stays under
//! OpenRouter's free daily limit and never spends money there.
//!
//! OpenRouter allows 50 requests a day to free models before 10 credits have been bought, and
//! 1,000 after, with 20 a minute either way. `AI_DAILY_CALLS` sets Dexera's share, 45 by default
//! and at most 950. A run opens an allowance with what is left of the share paced so far (a day's
//! calls are not all spent in its first hour), at most `MAX_CALLS_PER_RUN`, and settles what it
//! used when it ends. A count that cannot be read gives no calls: a model is never needed, so
//! the costlier mistake is calling. Every request sent counts, whatever it answered.

use std::sync::atomic::{AtomicU32, Ordering};

use crate::{
    budget::{Ledger, WriteBudgetStore},
    clock::Timestamp,
};

/// Calls one run may make at most: a news run's new stories (at most 20, one call each) are
/// mostly read by the deterministic stages, and the rest wait for no one. Twenty calls a minute is
/// OpenRouter's limit; one run every five minutes stays far under it.
pub const MAX_CALLS_PER_RUN: u32 = 8;
/// The day's calls when `AI_DAILY_CALLS` is unset: under the 50 OpenRouter allows a key that has
/// bought fewer than 10 credits.
pub const DEFAULT_CALLS_PER_DAY: u32 = 45;
/// The most `AI_DAILY_CALLS` may set: under the 1,000 a key that bought 10 credits gets.
pub const MAX_CALLS_PER_DAY: u32 = 950;
/// Calls a day may spend ahead of an even pace, so the first runs of a day are not starved.
const BURST: u32 = 4;
const MINUTES_PER_DAY: i64 = 24 * 60;

/// What one run may still call. Shared by the stages of the run; never below zero.
#[derive(Debug, Default)]
pub struct Allowance {
    left: AtomicU32,
    used: AtomicU32,
}

impl Allowance {
    pub fn new(calls: u32) -> Self {
        Self {
            left: AtomicU32::new(calls),
            used: AtomicU32::new(0),
        }
    }

    /// No calls at all.
    pub fn none() -> Self {
        Self::new(0)
    }

    /// Takes one call, if one is left.
    pub fn take(&self) -> bool {
        let taken = self
            .left
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |left| {
                left.checked_sub(1)
            })
            .is_ok();
        if taken {
            self.used.fetch_add(1, Ordering::Relaxed);
        }
        taken
    }

    /// Returns a call taken for a request that was never sent (`ModelError::Refused`), so the
    /// ledger counts only requests sent.
    pub fn give_back(&self) {
        let returned = self
            .used
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |used| {
                used.checked_sub(1)
            })
            .is_ok();
        if returned {
            self.left.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Calls taken so far.
    pub fn used(&self) -> u32 {
        self.used.load(Ordering::Relaxed)
    }

    pub fn left(&self) -> u32 {
        self.left.load(Ordering::Relaxed)
    }
}

/// The share of `daily` a day may have spent by `now`: an even pace plus `BURST`, never more than
/// `daily`.
pub fn paced(daily: u32, now: Timestamp) -> u32 {
    let minutes = (now.time_of_day() / 60_000).clamp(0, MINUTES_PER_DAY - 1) + 1;
    let even = i64::from(daily) * minutes / MINUTES_PER_DAY;
    u32::try_from(even)
        .unwrap_or(daily)
        .saturating_add(BURST)
        .min(daily)
}

/// The calls a run starting at `now` may make.
pub async fn open(budget: &dyn WriteBudgetStore, now: Timestamp, daily: u32) -> Allowance {
    let Ok(spent) = budget.spent(now.date(), Ledger::ModelCalls).await else {
        tracing::error!(
            ledger = Ledger::ModelCalls.name(),
            "model_allowance_unreadable"
        );
        return Allowance::none();
    };
    let spent = u32::try_from(spent).unwrap_or(u32::MAX);
    let room = paced(daily, now).saturating_sub(spent);
    Allowance::new(room.min(MAX_CALLS_PER_RUN))
}

/// Adds what the run used to the day's count. A count that cannot be added is logged: the next
/// run reads a count short by at most `MAX_CALLS_PER_RUN`, which OpenRouter's own limit absorbs
/// with a 429 and the deterministic fallback.
pub async fn settle(budget: &dyn WriteBudgetStore, now: Timestamp, allowance: &Allowance) {
    let used = allowance.used();
    if used == 0 {
        return;
    }
    if budget
        .add(now.date(), Ledger::ModelCalls, u64::from(used))
        .await
        .is_err()
    {
        tracing::error!(
            ledger = Ledger::ModelCalls.name(),
            calls = used,
            "model_allowance_unrecorded"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{budget::MemoryWriteBudget, clock::CivilDate};

    fn at(hour: i64, minute: i64) -> Timestamp {
        CivilDate::new(2026, 12, 12)
            .midnight()
            .unix_ms()
            .checked_add((hour * 60 + minute) * 60_000)
            .map(Timestamp::from_unix_ms)
            .unwrap()
    }

    #[test]
    fn a_call_never_sent_is_given_back() {
        let allowance = Allowance::new(1);
        assert!(allowance.take());
        allowance.give_back();
        assert_eq!((allowance.used(), allowance.left()), (0, 1));
        allowance.give_back();
        assert_eq!(
            (allowance.used(), allowance.left()),
            (0, 1),
            "never more than taken"
        );
    }

    #[test]
    fn an_allowance_is_taken_once_per_call() {
        let allowance = Allowance::new(2);
        assert!(allowance.take());
        assert!(allowance.take());
        assert!(!allowance.take());
        assert_eq!(allowance.used(), 2);
        assert_eq!(allowance.left(), 0);
        assert!(!Allowance::none().take());
    }

    #[test]
    fn a_day_is_paced() {
        assert_eq!(paced(45, at(0, 0)), 4);
        assert_eq!(paced(45, at(12, 0)), 26);
        assert_eq!(paced(45, at(23, 59)), 45);
        assert_eq!(paced(950, at(23, 59)), 950);
    }

    #[tokio::test]
    async fn a_run_gets_what_is_left_of_the_pace() {
        let budget = MemoryWriteBudget::default();
        let noon = at(12, 0);
        assert_eq!(open(&budget, noon, 45).await.left(), MAX_CALLS_PER_RUN);
        budget
            .add(noon.date(), Ledger::ModelCalls, 24)
            .await
            .unwrap();
        assert_eq!(open(&budget, noon, 45).await.left(), 2);
        let allowance = open(&budget, noon, 45).await;
        assert!(allowance.take());
        settle(&budget, noon, &allowance).await;
        assert_eq!(open(&budget, noon, 45).await.left(), 1);
    }

    #[tokio::test]
    async fn an_unreadable_count_gives_no_calls() {
        struct Broken;
        #[async_trait::async_trait]
        impl WriteBudgetStore for Broken {
            async fn spent(&self, _: CivilDate, _: Ledger) -> crate::store::StoreResult<u64> {
                Err(crate::store::StoreError)
            }
            async fn spent_since(&self, _: CivilDate, _: Ledger) -> crate::store::StoreResult<u64> {
                Err(crate::store::StoreError)
            }
            async fn add(&self, _: CivilDate, _: Ledger, _: u64) -> crate::store::StoreResult<u64> {
                Err(crate::store::StoreError)
            }
            async fn mark_spent(
                &self,
                _: CivilDate,
                _: Ledger,
                _: u64,
            ) -> crate::store::StoreResult<()> {
                Err(crate::store::StoreError)
            }
        }
        assert_eq!(open(&Broken, at(12, 0), 45).await.left(), 0);
    }
}
