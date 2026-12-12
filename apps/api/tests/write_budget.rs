//! The scheduled jobs' writes, from the code's constants and the deployed `wrangler.jsonc`, against
//! the rows `budget` lets them write a day (`budget::Ledger::daily_budget`, a share of what
//! Workers Paid includes, ADR 0022). At run time a job counts the rows D1 reports written and
//! stops for the day at its database's budget; these tests keep the worst case the constants
//! allow far under it, so a change to the cron, the mode or a row budget fails here before
//! production stops a job. On 2026-11-28 the ingester used up the free plan's
//! daily writes in about 20 minutes (ADR 0011 amendment).
//!
//! Counted: the ingester's candle and sync rows, which `HistoryMode::row_budget` caps per run, on
//! the minutes of its cron that are its own (`intelligence::slots`); the news ingester's articles,
//! which `ingest::MAX_ARTICLES_PER_DAY` caps per source and day, with its source row once a run;
//! each positioning family's weeks, which `positioning::MAX_ROWS_PER_DAY` caps, with its state row
//! a run; the statistics and funding runs' two rows each; and each bank's meeting page, two rows a
//! reading run, which reads at most every `meetings::ingest::RETRY` (ADR 0020).
//! Not bounded here, because no constant bounds them, though the ledgers count them at run time:
//! - the catalog rows the ingester writes when markets change (at most one per market each
//!   catalog run, plus its index row), and delisting notices, one per running alert;
//! - changed overflow parts of large wallet documents, which depend on historical activity;
//! - the daily cleanup's deletes (stale auth, chat and notification rows, expired candles),
//!   which depend on how much data has aged out. They count under a ledger of their own
//!   (`Ledger::CleanupRows`), which the cleanup reads between its chunks and steps.

use dexera_api::limits::Exact;
use dexera_api::{
    budget::{
        ALERTS_CRON, CLEANUP_CRON, CRONS, ECONOMIC_CALENDAR_CRON, Ledger, MARKET_SYNC_CRON,
        NEWS_SYNC_CRON,
    },
    clock::DAY,
    config::{
        self, EconomicCalendarProvider, MeetingsProvider, NewsProvider, PositioningProvider,
        Setting,
    },
    intelligence::{
        economic, funding, ingest, meetings, positioning,
        positioning::ReportFamily,
        slots::{self, MarketSlot},
        source, stats,
    },
    market::history::HistoryMode,
    plan,
};
use serde_json::Value;

/// Rows the account may write a day, every writer together, within the plan's margin.
const ROWS_WRITTEN_PER_DAY: usize = plan::ROWS_WRITTEN.least_daily_budget() as usize;

/// The market database's daily budget in the longest billing cycle, the smallest.
const MARKET_DAILY_BUDGET: u64 = Ledger::MarketRows.daily_budget(plan::LONGEST_CYCLE_DAYS);

/// What the scheduled jobs may write to the market database at worst: a fifth of its budget,
/// so the guard in `budget` never stops a job that keeps to its constants.
const SCHEDULED_WRITE_BUDGET: usize = MARKET_DAILY_BUDGET as usize / 5;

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

/// Economic calendar runs a day, from the deployed cron triggers.
fn economic_runs_per_day() -> usize {
    crons(&wrangler())
        .into_iter()
        .filter(|cron| *cron == ECONOMIC_CALENDAR_CRON)
        .map(runs_per_day)
        .sum()
}

#[test]
fn the_ingesters_write_well_under_their_budget() {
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
    let economic_runs = economic_runs_per_day();
    assert_eq!(economic_runs, 240, "economic calendar runs every 6 minutes");
    let economic = economic::ingest::rows_per_day(economic_runs);
    let worst_case = ingester_runs * HistoryMode::Lean.row_budget()
        + news
        + positioning
        + statistics
        + funding
        + meetings
        + economic
        + backfill_runs_per_day() * (ROWS_PER_SYNC_STEP + 6);
    assert!(
        worst_case <= SCHEDULED_WRITE_BUDGET,
        "the ingesters write up to {worst_case} rows a day; the budget is {SCHEDULED_WRITE_BUDGET} \
         of the market database's {}",
        MARKET_DAILY_BUDGET,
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

#[test]
fn production_reads_biquote_economic_calendar() {
    assert_eq!(
        wrangler()["vars"][Setting::EconomicCalendar.name()].as_str(),
        Some(EconomicCalendarProvider::BIQUOTE),
    );
}

// Claim and clear each touch the queue and its indexes. Empty queue checks write zero rows.
fn backfill_runs_per_day() -> usize {
    let config = wrangler();
    assert!(crons(&config).contains(&dexera_api::wallets::BACKFILL_CRON));
    runs_per_day(dexera_api::wallets::BACKFILL_CRON)
}

#[test]
fn the_alerts_run_every_minute_in_an_invocation_of_their_own() {
    let runs: usize = crons(&wrangler())
        .into_iter()
        .filter(|cron| *cron == ALERTS_CRON)
        .map(runs_per_day)
        .sum();
    assert_eq!(runs, 24 * 60);
}

#[test]
fn every_schedule_is_counted() {
    // Exactly the schedules the jobs are counted for; the cleanup's deletes are not bounded
    // (see above), and it runs once a day.
    let config = wrangler();
    let mut deployed = crons(&config);
    deployed.sort_unstable();
    let mut known: Vec<&str> = CRONS.iter().map(|(_, cron)| *cron).collect();
    known.sort_unstable();
    assert_eq!(deployed, known);
    assert_eq!(runs_per_day(CLEANUP_CRON), 1, "the cleanup runs once a day");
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
        "wrangler.jsonc keeps MARKET_HISTORY=lean until the market migration and backfill \
         (docs/plans/completed/market-history.md)",
    );
}

#[test]
fn full_history_would_reach_the_daily_budget() {
    // Why `full` needs the budget raised with it: at its worst it writes more than the market
    // database's share, and the guard would stop the ingester for the rest of the day.
    let full = ingester_runs_per_day() * HistoryMode::Full.row_budget();
    assert!(full as u64 > MARKET_DAILY_BUDGET, "{full}");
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
    assert!(worst * 20 <= ROWS_WRITTEN_PER_DAY / 40, "{worst}");
    // A wallet in view for eight hours, refreshed every five minutes.
    let typical = 8 * 12 * ROWS_PER_SYNC_STEP;
    assert!(typical * 100 <= ROWS_WRITTEN_PER_DAY / 50, "{typical}");
}
