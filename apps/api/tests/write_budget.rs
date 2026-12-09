//! D1's free plan allows 100,000 rows written a day for the whole Cloudflare account, both
//! databases together; past it, every write fails until 00:00 UTC, sign-in included. On
//! 2026-11-28 the market ingester used that up in about 20 minutes (ADR 0011 amendment). These
//! tests keep the scheduled jobs' worst case well under the limit, from the code's constants and
//! the deployed `wrangler.jsonc`, so a change to the cron, the mode or its row budget fails here
//! first.
//!
//! Counted: the ingester's candle and sync rows, which `HistoryMode::row_budget` caps per run, on
//! the minutes of its cron that are its own (`intelligence::slots`); the news ingester's articles,
//! which `ingest::MAX_ARTICLES_PER_DAY` caps per source and day, with its source row once a run;
//! each positioning family's weeks, which `positioning::MAX_ROWS_PER_DAY` caps, with its state row
//! a run; the statistics and funding runs' two rows each; and each bank's meeting page, two rows a
//! reading run, which reads at most every `meetings::ingest::RETRY` (ADR 0020).
//! Not counted, because no constant bounds them (see docs/plans/tech-debt.md):
//! - the catalog rows the ingester writes when markets change (at most one per market each
//!   catalog run, plus its index row), and delisting notices, one per running alert;
//! - changed overflow parts of large wallet documents, which depend on historical activity;
//! - the daily cleanup's deletes (stale auth, chat and notification rows, expired candles),
//!   which depend on how much data has aged out.

use dexera_api::limits::Exact;
use dexera_api::{
    clock::DAY,
    config::{self, MeetingsProvider, NewsProvider, PositioningProvider, Setting},
    intelligence::{
        funding, ingest, meetings, positioning,
        positioning::ReportFamily,
        slots::{self, MarketSlot},
        source, stats,
    },
    market::history::HistoryMode,
};
use serde_json::Value;

/// D1's free plan: rows written a day, for the whole account.
/// <https://developers.cloudflare.com/d1/platform/limits/>
const FREE_PLAN_ROWS_WRITTEN_PER_DAY: usize = 100_000;

/// The share of the free limit the scheduled jobs may use at worst, leaving the rest to the
/// account database's own writes (sign-in, sessions, alerts, notifications).
const SCHEDULED_WRITE_BUDGET: usize = FREE_PLAN_ROWS_WRITTEN_PER_DAY / 2;

/// The ingester's schedule, as `worker_entry::MARKET_SYNC_CRON` matches it.
const MARKET_SYNC_CRON: &str = "* * * * *";
/// The news ingester's schedule, as `worker_entry::NEWS_SYNC_CRON` matches it.
const NEWS_SYNC_CRON: &str = "*/5 * * * *";

const WRANGLER: &str = include_str!("../wrangler.jsonc");

/// `wrangler.jsonc` as JSON. It only has whole-line comments, which are dropped.
fn wrangler() -> Value {
    let json: String = WRANGLER
        .lines()
        .filter(|line| !line.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n");
    serde_json::from_str(&json).expect("wrangler.jsonc parses once whole-line comments go")
}

fn crons(config: &Value) -> Vec<&str> {
    config["triggers"]["crons"]
        .as_array()
        .expect("wrangler.jsonc lists cron triggers")
        .iter()
        .map(|cron| cron.as_str().expect("a cron is a string"))
        .collect()
}

/// How many times a day `cron` fires. Only the forms Dexera uses are understood: minute and hour
/// each `*`, `*/n` with n dividing the range, or one number, every other field `*`. Anything
/// else fails, so a new schedule has to be counted here before it deploys.
fn runs_per_day(cron: &str) -> usize {
    let fields: Vec<&str> = cron.split_whitespace().collect();
    let [minute, hour, "*", "*", "*"] = fields[..] else {
        panic!("count the runs of cron `{cron}` in this test");
    };
    let step = |field: &str, range: usize| {
        field
            .strip_prefix("*/")?
            .parse::<usize>()
            .ok()
            .filter(|step| *step > 0 && range.is_multiple_of(*step))
    };
    let count = |field: &str, range: usize| match field {
        "*" => range,
        every if step(every, range).is_some() => range / step(every, range).unwrap_or(1),
        number if number.parse::<usize>().is_ok_and(|value| value < range) => 1,
        _ => panic!("count the runs of cron `{cron}` in this test"),
    };
    count(minute, 60) * count(hour, 24)
}

/// Runs of the market cron a day, from the deployed cron triggers.
fn market_cron_runs_per_day() -> usize {
    crons(&wrangler())
        .into_iter()
        .filter(|cron| *cron == MARKET_SYNC_CRON)
        .map(runs_per_day)
        .sum()
}

/// Ingester runs a day: the market cron's minutes that are its own.
fn ingester_runs_per_day() -> usize {
    assert_eq!(
        market_cron_runs_per_day(),
        24 * 60,
        "the market cron runs once a minute"
    );
    slots::runs_per_day(MarketSlot::Market)
}

/// News runs a day, from the deployed cron triggers.
fn news_runs_per_day() -> usize {
    crons(&wrangler())
        .into_iter()
        .filter(|cron| *cron == NEWS_SYNC_CRON)
        .map(runs_per_day)
        .sum()
}

#[test]
fn the_ingesters_write_well_under_the_free_plan_limit() {
    let ingester_runs = ingester_runs_per_day();
    let news_runs = news_runs_per_day();
    assert_eq!(
        news_runs as u64,
        DAY.as_secs() / source::CADENCE.as_secs(),
        "news is read at its sources' cadence"
    );

    // One news source is configured (`NEWS`); each more adds its own daily cap.
    let news = ingest::rows_per_day(news_runs);
    // Both positioning families (`POSITIONING`), on their slots.
    let positioning: usize = ReportFamily::ALL
        .iter()
        .map(|family| {
            positioning::ingest::rows_per_day(slots::runs_per_day(MarketSlot::Positioning(*family)))
        })
        .sum();
    let statistics = stats::ingest::rows_per_day(slots::runs_per_day(MarketSlot::Statistics));
    let funding = funding::ingest::rows_per_day(slots::runs_per_day(MarketSlot::Funding));
    // Each bank (`MEETINGS`) has a slot an hour but reads only when due.
    let meetings: usize = meetings::page::SOURCES
        .iter()
        .map(|source| {
            assert!(slots::runs_per_day(MarketSlot::Meetings(source.bank)) > 0);
            meetings::ingest::rows_per_day()
        })
        .sum();
    let worst_case = ingester_runs * HistoryMode::Lean.row_budget()
        + news
        + positioning
        + statistics
        + funding
        + meetings
        + backfill_runs_per_day() * (ROWS_PER_SYNC_STEP + 6);
    assert!(
        worst_case <= SCHEDULED_WRITE_BUDGET,
        "the ingesters write up to {worst_case} rows a day; the budget is {SCHEDULED_WRITE_BUDGET} \
         of the free plan's {FREE_PLAN_ROWS_WRITTEN_PER_DAY}",
    );
}

#[test]
fn production_reads_investinglive() {
    assert_eq!(
        wrangler()["vars"][Setting::News.name()].as_str(),
        Some(NewsProvider::INVESTINGLIVE),
    );
}

#[test]
fn production_reads_the_cftc_positioning_reports() {
    assert_eq!(
        wrangler()["vars"][Setting::Positioning.name()].as_str(),
        Some(PositioningProvider::CFTC),
    );
}

#[test]
fn production_reads_the_banks_meeting_pages() {
    assert_eq!(
        wrangler()["vars"][Setting::Meetings.name()].as_str(),
        Some(MeetingsProvider::BANKS),
    );
}

// Claim and clear each touch the queue and its indexes. Empty queue checks write zero rows.
fn backfill_runs_per_day() -> usize {
    let config = wrangler();
    assert!(crons(&config).contains(&dexera_api::wallets::BACKFILL_CRON));
    runs_per_day(dexera_api::wallets::BACKFILL_CRON)
}

#[test]
fn every_schedule_is_counted() {
    // The daily cleanup is the only other schedule; its deletes are not bounded (see above).
    let config = wrangler();
    let others: Vec<_> = crons(&config)
        .into_iter()
        .filter(|cron| {
            *cron != MARKET_SYNC_CRON
                && *cron != NEWS_SYNC_CRON
                && *cron != dexera_api::wallets::BACKFILL_CRON
        })
        .collect();
    assert_eq!(
        others.len(),
        1,
        "one cleanup schedule besides the ingesters"
    );
    assert_eq!(runs_per_day(others[0]), 1, "the cleanup runs once a day");
}

#[test]
fn production_stores_lean_history() {
    assert_eq!(HistoryMode::default(), HistoryMode::Lean);
    assert_eq!(
        config::market_history(|_| None),
        Ok(HistoryMode::Lean),
        "an unset MARKET_HISTORY is lean"
    );
    assert_eq!(
        wrangler()["vars"][Setting::MarketHistory.name()].as_str(),
        Some(HistoryMode::LEAN),
        "wrangler.jsonc keeps MARKET_HISTORY=lean while Dexera is on the free plan (ADR 0011)",
    );
}

#[test]
fn full_history_does_not_fit_the_free_plan() {
    // Why production must not switch to `full` before an upgrade to Workers Paid.
    assert!(
        ingester_runs_per_day() * HistoryMode::Full.row_budget() > FREE_PLAN_ROWS_WRITTEN_PER_DAY
    );
    // Lean still has room for the minutes the context sources take: about 11,000 rows a day
    // are needed (ADR 0011), and the slots leave far more.
    assert!(ingester_runs_per_day() * HistoryMode::Lean.row_budget() >= 3 * 11_000);
}

#[test]
fn unknown_schedules_are_refused() {
    assert_eq!(runs_per_day("17 3 * * *"), 1);
    assert_eq!(runs_per_day("0 * * * *"), 24);
    assert_eq!(runs_per_day("*/5 * * * *"), 288);
    assert!(std::panic::catch_unwind(|| runs_per_day("*/7 * * * *")).is_err());
    assert!(std::panic::catch_unwind(|| runs_per_day("0 0 * * 1")).is_err());
}

/// Base rows one sync step writes: the wallet's document and the account's step counter, neither with
/// an index on what changes. `tests/harness/wallets.test.mjs` counts them in a local D1.
const ROWS_PER_SYNC_STEP: usize = 2;

#[test]
fn syncing_wallets_fits_beside_the_rest() {
    let steps = Exact::SyncWallet.quota().max as usize;
    assert_eq!(Exact::SyncWallet.quota().per, dexera_api::clock::DAY);
    // Base writes at the account quota, before any changed overflow parts.
    let worst = steps * ROWS_PER_SYNC_STEP;
    assert!(worst * 20 <= FREE_PLAN_ROWS_WRITTEN_PER_DAY / 4, "{worst}");
    // A wallet in view for eight hours, refreshed every five minutes.
    let typical = 8 * 12 * ROWS_PER_SYNC_STEP;
    assert!(
        typical * 100 <= FREE_PLAN_ROWS_WRITTEN_PER_DAY / 5,
        "{typical}"
    );
}
