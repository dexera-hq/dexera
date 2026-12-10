//! What Dexera's own writers may spend of what Workers Paid includes, the switches that pause the
//! scheduled jobs without a deploy, and the guard that holds both (ADR 0022).
//!
//! No spend limit covers D1 or R2, so these guards are the only stop there, and they fail closed.
//! Each ledger counts one kind of write a UTC day (`write_budget` in the account database): the
//! scheduled jobs' rows in each database, and pictures saved to R2. Before a job runs, `may_run`
//! reads its switches and its ledgers; after, `record` adds what it wrote. A ledger that reached
//! its day's budget (`Ledger::daily_budget`, its share of the billing cycle over the cycle's days)
//! stops its writers until the next UTC day, as does a count that cannot be read or is not known
//! (`hold` then marks the ledger spent for the day). `record` logs once on the run that passes
//! `plan::WARNING_PERCENT` of the day's or the cycle's budget (`write_budget_warning`), and once
//! on the run that reaches the day's (`write_budget_reached`).
//!
//! The rows counted are what D1 reports written (`rows_written`, indexes included) by every
//! statement of the job's invocation: the Worker meters each scheduled invocation's stores, one
//! meter a database, and adds what they counted to the ledger every `FLUSH_ROWS` and when the run
//! ends. A run the CPU limit stops loses at most what it wrote since its last flush. A result
//! without the figure, or whose metadata cannot be read, leaves the count unknown, which holds the
//! ledger for the day. The daily cleanup's deletes count apart (`Ledger::CleanupRows`), so a
//! backlog to delete stops the cleanup, never the jobs that write.
//!
//! Not counted: people's own writes, the ledgers' own rows (`write_budget`, an upsert a ledger a
//! flush) and the local chat simulation (docs/plans/tech-debt.md).
//!
//! Checking and counting are apart: `within` reads before a run and `record` adds during and after
//! it, so a run can pass the budget by what it writes, and runs that overlap (a cron still running
//! when the next starts, or pictures saved at once) can each pass the same check. The overshoot is
//! at most one run's worst case for each overlapping invocation, which the 10% storage margin in
//! `plan` absorbs: the jobs' worst cases (`tests/write_budget.rs`) are a small part of a day's
//! budget, the cleanup deletes candles in chunks of `CLEANUP_CHUNK` and checks its ledger between
//! them and between its steps, and a picture is one write. A conditional increment would not close
//! it, since the rows are written before they are counted. Overlapping runs can also both log the
//! same warning.
//!
//! A day whose count can neither be added to nor marked spent (D1 failing both) is held in the
//! isolate's memory instead (`HELD`), so the isolate's later runs that day stop. Another isolate
//! does not see it: that gap is the one left, and it needs D1 to fail twice in a row.
//!
//! A switch is a Worker variable or secret: `PAUSE_SCHEDULED_JOBS` for every job, or the job's own
//! (`Job::switch`). Set to anything but empty, `0`, `false` or `off`, it pauses the job. The
//! runbook in docs/engineering/deployment.md says how to flip one.

use std::sync::{
    Arc, Mutex, MutexGuard,
    atomic::{AtomicBool, Ordering},
};

use async_trait::async_trait;

use crate::{
    avatar::{image::AvatarImage, store::PictureStore},
    clock::{CivilDate, Timestamp},
    intelligence::slots::{self, MarketSlot},
    plan::{self, Cycle},
    store::{AvatarId, StoreError, StoreResult},
    wallets,
};

/// The market ingester's schedule. Some of its minutes run the context sources instead
/// (`intelligence::slots`), each in its own invocation. The wallet history backfill has its own
/// (`wallets::BACKFILL_CRON`).
pub const MARKET_SYNC_CRON: &str = "* * * * *";
/// The alert job's schedule: every minute too, written apart from the market cron so Cloudflare
/// runs it as an invocation of its own, whose CPU time and failures never touch the ingester's.
pub const ALERTS_CRON: &str = "*/1 * * * *";
/// The news ingester's schedule: its own invocation, so its CPU time is its own.
pub const NEWS_SYNC_CRON: &str = "*/5 * * * *";
/// The daily cleanup's schedule.
pub const CLEANUP_CRON: &str = "17 3 * * *";
/// Every schedule by the name the contract exports it under (`config::manifest`): exactly the
/// crons of `wrangler.jsonc`, which `tests/harness/deploy.test.mjs` holds it to, and the ones the
/// dev runner and the browser tests run.
pub const CRONS: [(&str, &str); 5] = [
    ("market_sync", MARKET_SYNC_CRON),
    ("alerts", ALERTS_CRON),
    ("news", NEWS_SYNC_CRON),
    ("wallet_history", wallets::BACKFILL_CRON),
    ("cleanup", CLEANUP_CRON),
];
/// The switch that pauses every scheduled job.
pub const PAUSE_ALL: &str = "PAUSE_SCHEDULED_JOBS";

/// One kind of scheduled run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Job {
    /// The market data ingester (ADR 0011).
    MarketSync,
    /// The news ingester (ADR 0019).
    News,
    /// A positioning report family (ADR 0020).
    Positioning,
    /// A market's seasonality and volatility (ADR 0020).
    Statistics,
    /// A market's funding history.
    Funding,
    /// A central bank's meeting page.
    Meetings,
    /// One step of a linked wallet's history backfill.
    WalletHistory,
    /// The daily cleanup.
    Cleanup,
    /// Every running alert, evaluated each minute (ADR 0023).
    Alerts,
}

impl Job {
    pub const ALL: [Self; 9] = [
        Self::Alerts,
        Self::MarketSync,
        Self::News,
        Self::Positioning,
        Self::Statistics,
        Self::Funding,
        Self::Meetings,
        Self::WalletHistory,
        Self::Cleanup,
    ];

    /// The job a scheduled event runs: its cron, and on the market cron the minute it was
    /// scheduled for. None for a schedule not in `CRONS`, which runs nothing.
    pub fn scheduled(cron: &str, minute: u32) -> Option<Self> {
        Some(match cron {
            NEWS_SYNC_CRON => Self::News,
            ALERTS_CRON => Self::Alerts,
            CLEANUP_CRON => Self::Cleanup,
            wallets::BACKFILL_CRON => Self::WalletHistory,
            MARKET_SYNC_CRON => match slots::market_slot(minute) {
                MarketSlot::Market => Self::MarketSync,
                MarketSlot::Positioning(_) => Self::Positioning,
                MarketSlot::Statistics => Self::Statistics,
                MarketSlot::Funding => Self::Funding,
                MarketSlot::Meetings(_) => Self::Meetings,
            },
            _ => return None,
        })
    }

    /// The name logs give it.
    pub const fn name(self) -> &'static str {
        match self {
            Self::MarketSync => "market_sync",
            Self::News => "news",
            Self::Positioning => "positioning",
            Self::Statistics => "statistics",
            Self::Funding => "funding",
            Self::Meetings => "meetings",
            Self::WalletHistory => "wallet_history",
            Self::Cleanup => "cleanup",
            Self::Alerts => "alerts",
        }
    }

    /// The variable that pauses this job alone.
    pub const fn switch(self) -> &'static str {
        match self {
            Self::MarketSync => "PAUSE_MARKET_SYNC",
            Self::News => "PAUSE_NEWS",
            Self::Positioning => "PAUSE_POSITIONING",
            Self::Statistics => "PAUSE_STATISTICS",
            Self::Funding => "PAUSE_FUNDING",
            Self::Meetings => "PAUSE_MEETINGS",
            Self::WalletHistory => "PAUSE_WALLET_HISTORY",
            Self::Cleanup => "PAUSE_CLEANUP",
            Self::Alerts => "PAUSE_ALERTS",
        }
    }

    /// The ledgers of what it writes. The ingester also writes delisting notices to the account
    /// database. The alerts and the cleanup count apart, so a busy market can stop its alerts for
    /// the day, and a backlog to delete the cleanup, but neither the ingester.
    pub const fn ledgers(self) -> &'static [Ledger] {
        match self {
            Self::MarketSync => &[Ledger::MarketRows, Ledger::AccountRows],
            Self::Cleanup => &[Ledger::CleanupRows],
            Self::News | Self::Positioning | Self::Statistics | Self::Funding | Self::Meetings => {
                &[Ledger::MarketRows]
            }
            Self::WalletHistory => &[Ledger::AccountRows],
            Self::Alerts => &[Ledger::AlertRows],
        }
    }

    /// The ledger the rows it writes to the market database (`market`) or the account database
    /// count under.
    pub const fn ledger_of(self, market: bool) -> Ledger {
        match (self, market) {
            (Self::Cleanup, _) => Ledger::CleanupRows,
            (_, true) => Ledger::MarketRows,
            (Self::Alerts, false) => Ledger::AlertRows,
            (_, false) => Ledger::AccountRows,
        }
    }

    /// The switch that pauses it, if one is on. `setting` reads a Worker variable or secret.
    pub fn paused_by(self, setting: impl Fn(&str) -> Option<String>) -> Option<&'static str> {
        [PAUSE_ALL, self.switch()]
            .into_iter()
            .find(|name| switched_on(setting(name).as_deref()))
    }
}

/// Whether a switch's value turns it on: anything but unset, empty, `0`, `false` or `off`. An
/// unexpected value pauses, which costs nothing.
pub fn switched_on(value: Option<&str>) -> bool {
    value.is_some_and(|value| {
        let value = value.trim();
        !(value.is_empty()
            || value == "0"
            || value.eq_ignore_ascii_case("false")
            || value.eq_ignore_ascii_case("off"))
    })
}

/// One kind of write Dexera counts against its budget.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ledger {
    /// Rows the scheduled jobs write to `dexera`, the account database.
    AccountRows,
    /// Rows the scheduled jobs write to `dexera-market`: market data, news and the context sources.
    MarketRows,
    /// Rows the alert job writes to `dexera`: triggers, their notifications and expiries.
    AlertRows,
    /// Rows the daily cleanup deletes from both databases, as D1 counts them.
    CleanupRows,
    /// Pictures saved to the `dexera-pictures` R2 bucket, each one Class A operation.
    PictureWrites,
}

impl Ledger {
    pub const ALL: [Self; 5] = [
        Self::AccountRows,
        Self::MarketRows,
        Self::AlertRows,
        Self::CleanupRows,
        Self::PictureWrites,
    ];

    /// The name it is counted under, and logged.
    pub const fn name(self) -> &'static str {
        match self {
            Self::AccountRows => "dexera",
            Self::MarketRows => "dexera-market",
            Self::AlertRows => "dexera-alerts",
            Self::CleanupRows => "dexera-cleanup",
            Self::PictureWrites => "dexera-pictures",
        }
    }

    /// What a billing cycle may spend: seventeen twentieths of the scheduled jobs' rows
    /// (`plan::SCHEDULED_ROWS_WRITTEN`) to the market database, a twentieth each to the alerts,
    /// the cleanup and the account database's other writers, and R2's writes within their margin.
    pub const fn cycle_budget(self) -> u64 {
        let twentieth = plan::SCHEDULED_ROWS_WRITTEN / 20;
        let market = twentieth * 17;
        match self {
            Self::MarketRows => market,
            Self::AlertRows | Self::CleanupRows => twentieth,
            Self::AccountRows => plan::SCHEDULED_ROWS_WRITTEN - market - 2 * twentieth,
            Self::PictureWrites => plan::R2_WRITES.cycle_budget(),
        }
    }

    /// What a day of a cycle of `cycle_days` may spend.
    pub const fn daily_budget(self, cycle_days: u64) -> u64 {
        self.cycle_budget() / cycle_days
    }
}

/// The ledgers' statements, which the D1 adapter runs and `plan::manifest` exports so
/// `tests/harness/budgets.test.mjs` runs them on the real migrations. The table and its column
/// keep the names of the migration that made them, though pictures count there too.
pub mod sql {
    pub const SPENT: &str = "SELECT rows FROM write_budget WHERE day = ?1 AND database = ?2";
    pub const SPENT_SINCE: &str = "SELECT COALESCE(SUM(rows), 0) AS rows FROM write_budget \
         WHERE day >= ?1 AND database = ?2";
    pub const ADD: &str = "INSERT INTO write_budget (day, database, rows) VALUES (?1, ?2, ?3) \
         ON CONFLICT (day, database) DO UPDATE SET rows = rows + excluded.rows RETURNING rows";
    /// Raises the day's count to at least `?3`, the day's budget, and never lowers it.
    pub const MARK_SPENT: &str = "INSERT INTO write_budget (day, database, rows) \
         VALUES (?1, ?2, ?3) ON CONFLICT (day, database) DO UPDATE SET rows = MAX(rows, excluded.rows)";

    pub const EXPORTED: [(&str, &str); 4] = [
        ("budget_spent", SPENT),
        ("budget_spent_since", SPENT_SINCE),
        ("budget_add", ADD),
        ("budget_mark_spent", MARK_SPENT),
    ];
}

/// Rows an alert's trigger writes at most, as D1 counts them (tests/harness/stream-reads.test.mjs):
/// the alert and the job's indexes it leaves or enters (3), then the notification with its five
/// indexes and the account's alert version (8). The ledger counts what D1 reports; this bounds a run.
pub const ROWS_PER_TRIGGER: u64 = 11;
/// Rows any other change of an alert writes at most (its side moved, or it expired): the alert and
/// the job's indexes it leaves or enters (4), and the account's alert version.
pub const ROWS_PER_CHANGE: u64 = 5;

/// Rows a metered invocation writes to a database before it adds them to the ledger, so a run
/// the CPU limit stops loses at most this many there. Each flush is one more upsert of
/// `write_budget`.
pub const FLUSH_ROWS: u64 = 2_000;
/// Candles the cleanup deletes in one statement, checking its ledger between them.
pub const CLEANUP_CHUNK: usize = 5_000;

/// The ledgers' counts, one row a ledger and UTC day (`write_budget` in the account database).
#[async_trait]
pub trait WriteBudgetStore: Send + Sync {
    /// What `ledger` counted on `day`; 0 before the day's first.
    async fn spent(&self, day: CivilDate, ledger: Ledger) -> StoreResult<u64>;
    /// What `ledger` counted from `since` on.
    async fn spent_since(&self, since: CivilDate, ledger: Ledger) -> StoreResult<u64>;
    /// Adds `count` to the day's and returns the new total.
    async fn add(&self, day: CivilDate, ledger: Ledger, count: u64) -> StoreResult<u64>;
    /// Raises the day's count to at least `budget`, so the day's later runs stop.
    async fn mark_spent(&self, day: CivilDate, ledger: Ledger, budget: u64) -> StoreResult<()>;
}

/// Ledgers held as spent in this isolate: the UTC day (`CivilDate::days`) and one bit a ledger.
/// What `hold` keeps when D1 could store neither the count nor the mark.
static HELD: Mutex<(i64, u8)> = Mutex::new((i64::MIN, 0));

const fn bit(ledger: Ledger) -> u8 {
    1 << ledger as u8
}

fn held(day: CivilDate, ledger: Ledger) -> bool {
    let held = *HELD.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    held.0 == day.days() && held.1 & bit(ledger) != 0
}

fn keep_held(day: CivilDate, ledger: Ledger) {
    let mut held = HELD.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if held.0 != day.days() {
        *held = (day.days(), 0);
    }
    held.1 |= bit(ledger);
}

/// Stops `ledger`'s writers for the rest of the day, because what they wrote is not known: its
/// count could not be added, or D1 did not report it. The mark also counts the day at its whole
/// budget towards the cycle. Should D1 refuse the mark too, the isolate holds the day itself.
pub async fn hold(
    writer: &'static str,
    budget: &dyn WriteBudgetStore,
    now: Timestamp,
    ledger: Ledger,
    reason: &'static str,
) {
    let today = now.date();
    let daily = ledger.daily_budget(Cycle::of(today).days);
    let marked = budget.mark_spent(today, ledger, daily).await.is_ok();
    if !marked {
        keep_held(today, ledger);
    }
    tracing::error!(
        writer,
        ledger = ledger.name(),
        reason,
        marked,
        "write_budget_held"
    );
}

/// Whether `ledger` may still spend today. Without a count to read, it may not: spending is the
/// costlier mistake.
pub async fn within(ledger: Ledger, budget: Option<&dyn WriteBudgetStore>, now: Timestamp) -> bool {
    let Some(budget) = budget else {
        tracing::error!(ledger = ledger.name(), "write_budget_unconfigured");
        return false;
    };
    let today = now.date();
    if held(today, ledger) {
        return false;
    }
    match budget.spent(today, ledger).await {
        // `record` logged the write that reached it.
        Ok(spent) => spent < ledger.daily_budget(Cycle::of(today).days),
        Err(StoreError) => {
            tracing::error!(ledger = ledger.name(), "write_budget_unreadable");
            false
        }
    }
}

/// Whether `job` may run now: its switches are off and each of its ledgers is within today's
/// budget. Each skipped run logs why, so a job that stopped for the day (the alerts, say, which
/// then fire for nobody until midnight UTC) shows in the logs every minute it is not running.
pub async fn may_run(
    job: Job,
    setting: impl Fn(&str) -> Option<String>,
    budget: Option<&dyn WriteBudgetStore>,
    now: Timestamp,
) -> bool {
    if let Some(switch) = job.paused_by(setting) {
        tracing::info!(job = job.name(), switch, "scheduled_job_paused");
        return false;
    }
    for &ledger in job.ledgers() {
        if !within(ledger, budget, now).await {
            tracing::warn!(
                job = job.name(),
                ledger = ledger.name(),
                "scheduled_job_over_budget"
            );
            return false;
        }
    }
    true
}

/// Whether `total`, having just grown by `added`, passed `limit`.
const fn passed(total: u64, added: u64, limit: u64) -> bool {
    total >= limit && total - added < limit
}

/// Adds what `writer` spent to each ledger, and logs on the write that passes the warning share
/// of the day's or the cycle's budget, or reaches the day's. A count that cannot be added is lost,
/// so the ledger is held for the rest of the day instead (`hold`): its writers stop rather than
/// read a count that is short.
pub async fn record(
    writer: &'static str,
    budget: Option<&dyn WriteBudgetStore>,
    now: Timestamp,
    spent: &[(Ledger, u64)],
) {
    let Some(budget) = budget else { return };
    let today = now.date();
    let cycle = Cycle::of(today);
    for &(ledger, count) in spent.iter().filter(|(_, count)| *count > 0) {
        let daily = ledger.daily_budget(cycle.days);
        let Ok(total) = budget.add(today, ledger, count).await else {
            tracing::error!(
                writer,
                ledger = ledger.name(),
                rows = count,
                "write_budget_unrecorded"
            );
            hold(writer, budget, now, ledger, "unrecorded").await;
            continue;
        };
        if passed(total, count, daily) {
            tracing::error!(
                writer,
                ledger = ledger.name(),
                spent = total,
                budget = daily,
                "write_budget_reached"
            );
        } else if passed(total, count, daily / 100 * plan::WARNING_PERCENT) {
            tracing::warn!(
                writer,
                ledger = ledger.name(),
                spent = total,
                budget = daily,
                period = "day",
                "write_budget_warning"
            );
        }
        let warning = ledger.cycle_budget() / 100 * plan::WARNING_PERCENT;
        match budget.spent_since(cycle.start, ledger).await {
            Ok(cycle_total) if passed(cycle_total, count, warning) => tracing::warn!(
                writer,
                ledger = ledger.name(),
                spent = cycle_total,
                budget = ledger.cycle_budget(),
                period = "cycle",
                "write_budget_warning"
            ),
            Ok(_) => {}
            Err(StoreError) => {
                tracing::error!(writer, ledger = ledger.name(), "write_budget_unreadable");
            }
        }
    }
}

/// R2 pictures held to their ledger: a save is refused once the day's writes reach the budget,
/// and the person reads that pictures are unavailable.
pub struct MeteredPictures {
    pub pictures: Arc<dyn PictureStore>,
    pub budget: Arc<dyn WriteBudgetStore>,
    pub now: fn() -> Timestamp,
}

#[async_trait]
impl PictureStore for MeteredPictures {
    async fn put(&self, id: AvatarId, image: &AvatarImage) -> StoreResult<()> {
        let now = (self.now)();
        if !within(Ledger::PictureWrites, Some(&*self.budget), now).await {
            return Err(StoreError);
        }
        self.pictures.put(id, image).await?;
        record(
            "picture",
            Some(&*self.budget),
            now,
            &[(Ledger::PictureWrites, 1)],
        )
        .await;
        Ok(())
    }

    async fn get(&self, id: AvatarId) -> StoreResult<Option<Vec<u8>>> {
        self.pictures.get(id).await
    }

    async fn delete(&self, id: AvatarId) -> StoreResult<()> {
        self.pictures.delete(id).await
    }
}

/// The counts in memory, for tests. `failing_adds` makes `add` fail, as D1 can after a run, and
/// `failing_marks` makes `mark_spent` fail too.
#[derive(Default)]
pub struct MemoryWriteBudget(Mutex<Vec<(CivilDate, Ledger, u64)>>, AtomicBool, AtomicBool);

impl MemoryWriteBudget {
    /// Makes each later `add` fail, or succeed again.
    pub fn failing_adds(&self, failing: bool) {
        self.1.store(failing, Ordering::Relaxed);
    }

    /// Makes each later `mark_spent` fail, or succeed again.
    pub fn failing_marks(&self, failing: bool) {
        self.2.store(failing, Ordering::Relaxed);
    }

    fn rows(&self) -> MutexGuard<'_, Vec<(CivilDate, Ledger, u64)>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[async_trait]
impl WriteBudgetStore for MemoryWriteBudget {
    async fn spent(&self, day: CivilDate, ledger: Ledger) -> StoreResult<u64> {
        Ok(self
            .rows()
            .iter()
            .filter(|(d, l, _)| *d == day && *l == ledger)
            .map(|(_, _, count)| count)
            .sum())
    }

    async fn spent_since(&self, since: CivilDate, ledger: Ledger) -> StoreResult<u64> {
        Ok(self
            .rows()
            .iter()
            .filter(|(d, l, _)| *d >= since && *l == ledger)
            .map(|(_, _, count)| count)
            .sum())
    }

    async fn add(&self, day: CivilDate, ledger: Ledger, count: u64) -> StoreResult<u64> {
        if self.1.load(Ordering::Relaxed) {
            return Err(StoreError);
        }
        self.rows().push((day, ledger, count));
        self.spent(day, ledger).await
    }

    async fn mark_spent(&self, day: CivilDate, ledger: Ledger, budget: u64) -> StoreResult<()> {
        if self.2.load(Ordering::Relaxed) {
            return Err(StoreError);
        }
        let spent = self.spent(day, ledger).await?;
        if spent < budget {
            self.rows().push((day, ledger, budget - spent));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::avatar::store::MemoryPictureStore;

    /// Ten in the morning, UTC, of `day` December 2026, in the cycle that started on 12 November.
    fn day(day: i64) -> Timestamp {
        let hours = CivilDate::new(2026, 12, day).days() * 24 + 10;
        Timestamp::from_unix_ms(hours * 3_600_000)
    }

    const NOVEMBER_CYCLE: u64 = 30;

    #[test]
    fn switches_pause_on_any_value_but_off() {
        for off in [
            None,
            Some(""),
            Some(" "),
            Some("0"),
            Some("false"),
            Some("OFF"),
        ] {
            assert!(!switched_on(off), "{off:?}");
        }
        for on in ["1", "true", "on", "yes", "paused"] {
            assert!(switched_on(Some(on)), "{on}");
        }
    }

    #[test]
    fn every_job_has_its_own_switch() {
        let mut names: Vec<_> = Job::ALL.iter().map(|job| job.switch()).collect();
        names.push(PAUSE_ALL);
        let count = names.len();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), count);
    }

    #[test]
    fn the_global_switch_pauses_every_job() {
        for job in Job::ALL {
            let setting = |name: &str| (name == PAUSE_ALL).then(|| "1".to_owned());
            assert_eq!(job.paused_by(setting), Some(PAUSE_ALL));
            let own = |name: &str| (name == job.switch()).then(|| "true".to_owned());
            assert_eq!(job.paused_by(own), Some(job.switch()));
            assert_eq!(job.paused_by(|_| None), None);
        }
    }

    #[test]
    fn schedules_name_their_jobs() {
        assert_eq!(Job::scheduled(NEWS_SYNC_CRON, 5), Some(Job::News));
        assert_eq!(Job::scheduled(CLEANUP_CRON, 17), Some(Job::Cleanup));
        assert_eq!(Job::scheduled(MARKET_SYNC_CRON, 0), Some(Job::MarketSync));
        assert_eq!(Job::scheduled(MARKET_SYNC_CRON, 3), Some(Job::Positioning));
        assert_eq!(Job::scheduled(MARKET_SYNC_CRON, 13), Some(Job::Statistics));
        assert_eq!(Job::scheduled(MARKET_SYNC_CRON, 8), Some(Job::Funding));
        assert_eq!(Job::scheduled(MARKET_SYNC_CRON, 7), Some(Job::Meetings));
        assert_eq!(
            Job::scheduled(wallets::BACKFILL_CRON, 10),
            Some(Job::WalletHistory)
        );
        // Each job has a switch of its own.
        let switches: std::collections::HashSet<&str> =
            Job::ALL.iter().map(|job| job.switch()).collect();
        assert_eq!(switches.len(), Job::ALL.len());
        // A schedule this build does not know runs nothing, rather than a job it was not for.
        assert_eq!(Job::scheduled("0 * * * *", 0), None);
        // Alerts run every minute on a cron of their own, and on no other.
        for minute in 0..60 {
            assert_eq!(Job::scheduled(ALERTS_CRON, minute), Some(Job::Alerts));
            assert_ne!(Job::scheduled(MARKET_SYNC_CRON, minute), Some(Job::Alerts));
        }
        // Each schedule is distinct, so each is an invocation of its own.
        let crons: std::collections::HashSet<&str> = CRONS.iter().map(|(_, cron)| *cron).collect();
        assert_eq!(crons.len(), CRONS.len());
    }

    #[test]
    fn the_databases_share_the_scheduled_jobs_rows() {
        let rows = Ledger::MarketRows.cycle_budget()
            + Ledger::AccountRows.cycle_budget()
            + Ledger::AlertRows.cycle_budget()
            + Ledger::CleanupRows.cycle_budget();
        assert_eq!(rows, plan::SCHEDULED_ROWS_WRITTEN);
        // What people write keeps the rest of the margin.
        assert!(rows < plan::ROWS_WRITTEN.cycle_budget());
        assert!(Ledger::PictureWrites.cycle_budget() < plan::R2_WRITES.included);
    }

    #[tokio::test]
    async fn a_job_stops_for_the_day_at_its_budget() {
        let store = MemoryWriteBudget::default();
        let now = day(9);
        let budget = Ledger::MarketRows.daily_budget(NOVEMBER_CYCLE);
        assert!(may_run(Job::News, |_| None, Some(&store), now).await);
        record(
            "news",
            Some(&store),
            now,
            &[(Ledger::MarketRows, budget - 1)],
        )
        .await;
        assert!(may_run(Job::News, |_| None, Some(&store), now).await);
        record("news", Some(&store), now, &[(Ledger::MarketRows, 1)]).await;
        assert!(!may_run(Job::News, |_| None, Some(&store), now).await);
        assert!(!may_run(Job::MarketSync, |_| None, Some(&store), now).await);
        // The cleanup counts apart.
        assert!(may_run(Job::Cleanup, |_| None, Some(&store), now).await);
        // The next day starts at 0.
        assert!(may_run(Job::News, |_| None, Some(&store), day(10)).await);
    }

    #[tokio::test]
    async fn the_account_database_has_its_own_budget() {
        let store = MemoryWriteBudget::default();
        let now = day(9);
        let budget = Ledger::AccountRows.daily_budget(NOVEMBER_CYCLE);
        record(
            "wallet_history",
            Some(&store),
            now,
            &[(Ledger::AccountRows, budget)],
        )
        .await;
        assert!(!may_run(Job::WalletHistory, |_| None, Some(&store), now).await);
        assert!(!may_run(Job::MarketSync, |_| None, Some(&store), now).await);
        assert!(may_run(Job::Cleanup, |_| None, Some(&store), now).await);
        assert!(may_run(Job::News, |_| None, Some(&store), now).await);
        assert!(may_run(Job::Alerts, |_| None, Some(&store), now).await);
    }

    #[tokio::test]
    async fn alerts_stop_at_their_own_budget_and_nothing_else_does() {
        let store = MemoryWriteBudget::default();
        let now = day(9);
        let budget = Ledger::AlertRows.daily_budget(NOVEMBER_CYCLE);
        record("alerts", Some(&store), now, &[(Ledger::AlertRows, budget)]).await;
        assert!(!may_run(Job::Alerts, |_| None, Some(&store), now).await);
        for job in Job::ALL.into_iter().filter(|job| *job != Job::Alerts) {
            assert!(may_run(job, |_| None, Some(&store), now).await, "{job:?}");
        }
        assert!(may_run(Job::Alerts, |_| None, Some(&store), day(10)).await);
    }

    #[tokio::test]
    async fn without_a_count_nothing_runs() {
        assert!(!may_run(Job::News, |_| None, None, day(9)).await);
    }

    #[tokio::test]
    async fn a_paused_job_does_not_run() {
        let store = MemoryWriteBudget::default();
        let setting = |name: &str| (name == "PAUSE_NEWS").then(|| "1".to_owned());
        assert!(!may_run(Job::News, setting, Some(&store), day(9)).await);
        assert!(may_run(Job::Statistics, setting, Some(&store), day(9)).await);
    }

    #[test]
    fn warnings_fire_once_on_the_write_that_passes() {
        assert!(passed(75, 5, 75));
        assert!(passed(80, 10, 75));
        assert!(!passed(80, 5, 75));
        assert!(!passed(74, 74, 75));
    }

    #[tokio::test]
    async fn a_count_that_cannot_be_added_stops_the_day() {
        let store = MemoryWriteBudget::default();
        let now = day(9);
        record("news", Some(&store), now, &[(Ledger::MarketRows, 10)]).await;
        assert!(may_run(Job::News, |_| None, Some(&store), now).await);
        store.failing_adds(true);
        record("news", Some(&store), now, &[(Ledger::MarketRows, 10)]).await;
        store.failing_adds(false);
        // The lost rows would leave the count short, so the day is spent instead.
        let budget = Ledger::MarketRows.daily_budget(NOVEMBER_CYCLE);
        assert_eq!(
            store.spent(now.date(), Ledger::MarketRows).await,
            Ok(budget)
        );
        assert!(!may_run(Job::News, |_| None, Some(&store), now).await);
        // Other ledgers and the next day are not held.
        assert!(may_run(Job::WalletHistory, |_| None, Some(&store), now).await);
        assert!(may_run(Job::News, |_| None, Some(&store), day(10)).await);
        // A day already past its budget keeps its count.
        let over = budget + 5;
        record("news", Some(&store), day(11), &[(Ledger::MarketRows, over)]).await;
        store.failing_adds(true);
        record("news", Some(&store), day(11), &[(Ledger::MarketRows, 1)]).await;
        assert_eq!(
            store.spent(day(11).date(), Ledger::MarketRows).await,
            Ok(over)
        );
    }

    #[tokio::test]
    async fn a_backlog_to_delete_stops_only_the_cleanup() {
        let store = MemoryWriteBudget::default();
        let now = day(9);
        let budget = Ledger::CleanupRows.daily_budget(NOVEMBER_CYCLE);
        record(
            "cleanup",
            Some(&store),
            now,
            &[(Ledger::CleanupRows, budget * 3)],
        )
        .await;
        assert!(!may_run(Job::Cleanup, |_| None, Some(&store), now).await);
        for job in Job::ALL.into_iter().filter(|job| *job != Job::Cleanup) {
            assert!(may_run(job, |_| None, Some(&store), now).await, "{job:?}");
        }
    }

    #[test]
    fn each_database_counts_under_a_ledger_that_stops_its_job() {
        assert_eq!(Job::Alerts.ledger_of(false), Ledger::AlertRows);
        assert_eq!(Job::Cleanup.ledger_of(true), Ledger::CleanupRows);
        assert_eq!(Job::MarketSync.ledger_of(false), Ledger::AccountRows);
        assert_eq!(Job::News.ledger_of(true), Ledger::MarketRows);
        // The databases each job writes to count under ledgers that stop it.
        for (job, market) in [
            (Job::MarketSync, true),
            (Job::MarketSync, false),
            (Job::News, true),
            (Job::Positioning, true),
            (Job::Statistics, true),
            (Job::Funding, true),
            (Job::Meetings, true),
            (Job::WalletHistory, false),
            (Job::Alerts, false),
            (Job::Cleanup, true),
            (Job::Cleanup, false),
        ] {
            assert!(job.ledgers().contains(&job.ledger_of(market)), "{job:?}");
        }
    }

    #[tokio::test]
    async fn a_count_neither_added_nor_marked_holds_the_isolate() {
        // No other test uses the 20th, since the hold is the isolate's.
        let store = MemoryWriteBudget::default();
        let now = day(20);
        store.failing_adds(true);
        store.failing_marks(true);
        record("alerts", Some(&store), now, &[(Ledger::AlertRows, 10)]).await;
        store.failing_adds(false);
        store.failing_marks(false);
        // D1 is back and reads 0, but the isolate remembers.
        assert_eq!(store.spent(now.date(), Ledger::AlertRows).await, Ok(0));
        assert!(!may_run(Job::Alerts, |_| None, Some(&store), now).await);
        assert!(may_run(Job::News, |_| None, Some(&store), now).await);
        assert!(may_run(Job::Alerts, |_| None, Some(&store), day(21)).await);
    }

    #[tokio::test]
    async fn an_unknown_count_holds_the_day() {
        let store = MemoryWriteBudget::default();
        let now = day(22);
        hold("news", &store, now, Ledger::MarketRows, "unreported").await;
        assert!(!may_run(Job::News, |_| None, Some(&store), now).await);
        assert!(may_run(Job::Alerts, |_| None, Some(&store), now).await);
    }

    fn morning() -> Timestamp {
        day(9)
    }

    #[tokio::test]
    async fn pictures_stop_at_their_daily_budget() {
        let budget = Arc::new(MemoryWriteBudget::default());
        let pictures = MeteredPictures {
            pictures: Arc::new(MemoryPictureStore::default()),
            budget: budget.clone(),
            now: morning,
        };
        let png = [b"\x89PNG\r\n\x1a\n".as_slice(), &[0; 8]].concat();
        let image = AvatarImage::from_bytes(png).expect("a PNG");
        assert!(pictures.put(AvatarId::new(), &image).await.is_ok());
        let left = Ledger::PictureWrites.daily_budget(NOVEMBER_CYCLE) - 1;
        record(
            "test",
            Some(&*budget),
            morning(),
            &[(Ledger::PictureWrites, left)],
        )
        .await;
        assert!(pictures.put(AvatarId::new(), &image).await.is_err());
    }
}
