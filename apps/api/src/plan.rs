//! Cloudflare's Workers Paid plan (ADR 0022), as far as the code is held to it, Dexera's own
//! budgets within it, and what open streams and the ingester read of it. `manifest` is exported
//! (`contracts/reads.json`), so the harness that prices a day of reads restates none of it.
//!
//! Dexera stays inside what the $5 subscription includes, with no overage. Each budget is a share
//! of what a billing cycle includes (`Allowance::cycle_budget`), and a day's is that over the
//! cycle's days (`Allowance::daily_budget`). The derivation and the expected use against it are in
//! docs/engineering/deployment.md, "Plan and budgets".
//! <https://developers.cloudflare.com/workers/platform/pricing/>
//! <https://developers.cloudflare.com/workers/platform/limits/>
//! <https://developers.cloudflare.com/d1/platform/pricing/>
//! <https://developers.cloudflare.com/r2/pricing/>

use serde_json::{Value, json};

use crate::{
    alerts, budget, chat, clock::CivilDate, intelligence, market::hyperliquid::sync, moderation,
    sql, sse, wallets, watchlists,
};

/// D1 queries one invocation may make; the rest fail. A batch counts as one.
pub const QUERIES_PER_INVOCATION: u32 = 1_000;
/// Requests to other services one invocation may make by default; the rest fail.
pub const FETCHES_PER_INVOCATION: u32 = 10_000;

/// The day of the month each billing cycle starts on: the 12th for every subscription (Billing,
/// Subscriptions, confirmed on 2026-12-10).
pub const CYCLE_START_DAY: i64 = 12;
const _: () = assert!(CYCLE_START_DAY >= 1 && CYCLE_START_DAY <= 28);
/// The longest cycle, whose days give the smallest daily budget, for checks made in advance.
pub const LONGEST_CYCLE_DAYS: u64 = 31;

/// Workers requests and CPU time: a spend limit stops every Worker at the first cent of overage
/// until the next cycle, so the margin also covers Cloudflare's metering delay.
pub const WORKERS_MARGIN_PERCENT: u64 = 85;
/// D1 and R2, which no spend limit covers: Dexera's own guards stop its writers there.
pub const STORAGE_MARGIN_PERCENT: u64 = 90;
/// A ledger's day or cycle that passes this share of its budget logs a warning (`budget`).
pub const WARNING_PERCENT: u64 = 75;
/// The share of D1's written rows the scheduled jobs may use; the rest is left to what people do.
pub const SCHEDULED_WRITE_PERCENT: u64 = 75;

/// What the subscription includes of one thing in a billing cycle, and the share Dexera plans to
/// use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Allowance {
    pub included: u64,
    pub margin_percent: u64,
}

impl Allowance {
    const fn new(included: u64, margin_percent: u64) -> Self {
        Self {
            included,
            margin_percent,
        }
    }

    /// What a cycle may use.
    pub const fn cycle_budget(self) -> u64 {
        self.included / 100 * self.margin_percent
    }

    /// What a day of a cycle of `cycle_days` may use.
    pub const fn daily_budget(self, cycle_days: u64) -> u64 {
        self.cycle_budget() / cycle_days
    }

    /// A day's budget in the longest cycle, the smallest.
    pub const fn least_daily_budget(self) -> u64 {
        self.daily_budget(LONGEST_CYCLE_DAYS)
    }
}

/// Requests, both Workers' and every scheduled run.
pub const REQUESTS: Allowance = Allowance::new(10_000_000, WORKERS_MARGIN_PERCENT);
/// CPU milliseconds, both Workers'.
pub const CPU_MS: Allowance = Allowance::new(30_000_000, WORKERS_MARGIN_PERCENT);
/// D1 rows read, every database together.
pub const ROWS_READ: Allowance = Allowance::new(25_000_000_000, STORAGE_MARGIN_PERCENT);
/// D1 rows written, every database together, indexes included.
pub const ROWS_WRITTEN: Allowance = Allowance::new(50_000_000, STORAGE_MARGIN_PERCENT);
/// D1 bytes stored (a month's average), every database together.
pub const D1_BYTES: Allowance = Allowance::new(5_000_000_000, STORAGE_MARGIN_PERCENT);
/// R2 writes (Class A: a picture saved). Deleting is free.
pub const R2_WRITES: Allowance = Allowance::new(1_000_000, STORAGE_MARGIN_PERCENT);
/// R2 reads (Class B: a picture served).
pub const R2_READS: Allowance = Allowance::new(10_000_000, STORAGE_MARGIN_PERCENT);
/// R2 bytes stored.
pub const R2_BYTES: Allowance = Allowance::new(10_000_000_000, STORAGE_MARGIN_PERCENT);

/// What the scheduled jobs may write in a cycle; `budget::Ledger` shares it between the databases.
pub const SCHEDULED_ROWS_WRITTEN: u64 = ROWS_WRITTEN.cycle_budget() / 100 * SCHEDULED_WRITE_PERCENT;

/// A billing cycle: its first day and how many days it has.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cycle {
    pub start: CivilDate,
    pub days: u64,
}

impl Cycle {
    /// The cycle `date` falls in.
    pub const fn of(date: CivilDate) -> Self {
        let (year, month) = if date.day >= CYCLE_START_DAY {
            (date.year, date.month)
        } else if date.month == 1 {
            (date.year - 1, 12)
        } else {
            (date.year, date.month - 1)
        };
        let (next_year, next_month) = if month == 12 {
            (year + 1, 1)
        } else {
            (year, month + 1)
        };
        let start = CivilDate::new(year, month, CYCLE_START_DAY);
        let next = CivilDate::new(next_year, next_month, CYCLE_START_DAY);
        Self {
            start,
            days: (next.days() - start.days()) as u64,
        }
    }
}

/// What a cycle includes of one thing and what Dexera may use of it, as `pnpm usage` reads them.
fn allowance(allowance: Allowance) -> Value {
    json!({ "included": allowance.included, "cycle_budget": allowance.cycle_budget() })
}

/// The budgets, how open streams are paced and the statements they and the ingester repeat.
pub fn manifest() -> Value {
    json!({
        "cycle_start_day": CYCLE_START_DAY,
        "rows_read_per_day": ROWS_READ.least_daily_budget(),
        "requests_per_day": REQUESTS.least_daily_budget(),
        "cpu_ms_per_day": CPU_MS.least_daily_budget(),
        "rows_written_per_day": ROWS_WRITTEN.least_daily_budget(),
        "scheduled_rows_written_per_day": SCHEDULED_ROWS_WRITTEN / LONGEST_CYCLE_DAYS,
        "budgets": {
            "warning_percent": WARNING_PERCENT,
            "resources": {
                "requests": allowance(REQUESTS),
                "cpu_ms": allowance(CPU_MS),
                "rows_read": allowance(ROWS_READ),
                "rows_written": allowance(ROWS_WRITTEN),
                "d1_bytes": allowance(D1_BYTES),
                "r2_writes": allowance(R2_WRITES),
                "r2_reads": allowance(R2_READS),
                "r2_bytes": allowance(R2_BYTES),
            },
            "ledgers": budget::Ledger::ALL
                .iter()
                .map(|ledger| (ledger.name().to_owned(), json!(ledger.cycle_budget())))
                .collect::<serde_json::Map<_, _>>(),
            // Ledgers whose day is a setting rather than their share of the cycle:
            // `scripts/usage.mjs` reads the setting from `wrangler.jsonc`, else the default.
            "daily_ledgers": budget::Ledger::ALL
                .iter()
                .filter_map(|ledger| {
                    let daily = ledger.daily_setting()?;
                    Some((
                        ledger.name().to_owned(),
                        json!({ "setting": daily.setting.name(), "default": daily.default }),
                    ))
                })
                .collect::<serde_json::Map<_, _>>(),
        },
        "check_seconds": sse::HEARTBEAT.as_secs(),
        "alerts": {
            "check_seconds": alerts::VISIBLE_CHECK.as_secs(),
            "hidden_check_seconds": alerts::HIDDEN_CHECK.as_secs(),
            "batch": alerts::CHECK_BATCH,
            "job_groups": alerts::job::MAX_GROUPS,
            "job_due": alerts::job::MAX_DUE,
            "job_writes": alerts::job::MAX_WRITES,
            "job_range_reads": alerts::job::MAX_RANGE_READS,
            "rows_per_trigger": crate::budget::ROWS_PER_TRIGGER,
            "rows_per_change": crate::budget::ROWS_PER_CHANGE,
        },
        "room": {
            "poll_seconds": chat::RHYTHM.quiet.as_secs(),
            "typing_every": chat::TYPING_EVERY,
            "shortest_seconds": chat::SHORTEST_STREAM.as_secs(),
            "typists": chat::store::MAX_TYPISTS_READ,
        },
        "watchlist": {
            "poll_seconds": watchlists::PRICE_POLL.as_secs(),
            "shortest_seconds": watchlists::SHORTEST_STREAM.as_secs(),
            "shortest_blind_seconds": watchlists::SHORTEST_BLIND_STREAM.as_secs(),
        },
        "ingester": { "due_per_interval": sync::DUE_PER_INTERVAL },
        "news": {
            "articles_per_day": intelligence::ingest::MAX_ARTICLES_PER_DAY,
            "rows_per_article": intelligence::ingest::rows_per_article(),
            "page": intelligence::MAX_PAGE,
            "overview_rows": intelligence::store::MAX_OVERVIEW_ROWS,
            "overview_ttl_seconds": intelligence::OVERVIEW_TTL.as_secs(),
        },
        "context": {
            "positioning_rows_per_run": intelligence::positioning::report::ROWS_PER_RUN,
            "positioning_rows_per_day": intelligence::positioning::MAX_ROWS_PER_DAY,
            "positioning_read_rows": intelligence::positioning::store::MAX_ROWS,
            "stats_rows_per_run": intelligence::stats::ingest::ROWS_PER_RUN,
            "stats_read_rows": intelligence::lexicon::MAX_MARKET_ROWS,
            "funding_rows_per_run": intelligence::funding::ingest::ROWS_PER_RUN,
            "funding_read_rows": intelligence::lexicon::MAX_MARKET_ROWS,
            "meetings_rows_per_run": intelligence::meetings::ingest::ROWS_PER_RUN,
            "meetings_read_rows": intelligence::meetings::MAX_BANKS,
            "economic_events_per_run": intelligence::economic::ingest::MAX_EVENTS_PER_RUN,
            "economic_events_per_day": intelligence::economic::ingest::MAX_EVENTS_PER_DAY,
            "economic_rows_per_event": intelligence::economic::ingest::ROWS_PER_EVENT,
            "economic_read_rows": intelligence::calendar::MAX_EVENTS,
            "economic_history_prints": intelligence::economic::MAX_HISTORY_PRINTS,
            "economic_countries_rows": intelligence::economic::MAX_COUNTRIES,
            "cache_seconds": intelligence::CONTEXT_TTL.as_secs(),
        },
        "statements": sql::REPEATED
            .iter()
            .chain(&moderation::sql::EXPORTED)
            .chain(&moderation::report_sql::EXPORTED)
            .chain(&moderation::block_sql::EXPORTED)
            .chain(&wallets::sql::EXPORTED)
            .chain(&intelligence::sql::EXPORTED)
            .chain(&budget::sql::EXPORTED)
            .map(|(name, statement)| ((*name).to_owned(), json!(statement)))
            .collect::<serde_json::Map<_, _>>(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cycles_run_from_the_start_day_to_the_next() {
        let cycle = Cycle::of(CivilDate::new(2026, 12, 9));
        assert_eq!(cycle.start, CivilDate::new(2026, 11, CYCLE_START_DAY));
        assert_eq!(cycle.days, 30);
        let cycle = Cycle::of(CivilDate::new(2026, 12, CYCLE_START_DAY));
        assert_eq!(
            (cycle.start, cycle.days),
            (CivilDate::new(2026, 12, 12), 31)
        );
        let cycle = Cycle::of(CivilDate::new(2027, 1, 3));
        assert_eq!(cycle.start, CivilDate::new(2026, 12, 12));
        let cycle = Cycle::of(CivilDate::new(2027, 2, 20));
        assert_eq!(cycle.days, 28);
    }

    #[test]
    fn every_budget_keeps_a_margin() {
        for allowance in [
            REQUESTS,
            CPU_MS,
            ROWS_READ,
            ROWS_WRITTEN,
            R2_WRITES,
            R2_READS,
        ] {
            assert!(allowance.cycle_budget() < allowance.included);
            assert!(
                allowance.least_daily_budget() * LONGEST_CYCLE_DAYS <= allowance.cycle_budget()
            );
        }
        assert_eq!(REQUESTS.least_daily_budget(), 274_193);
        assert_eq!(ROWS_WRITTEN.cycle_budget(), 45_000_000);
    }
}
