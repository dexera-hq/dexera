//! The ingester: copies Hyperliquid's catalog and closed candles into the `MarketStore`. The
//! Worker's cron runs it once a minute.
//!
//! Each run spends at most `SYNC_BUDGET` of Hyperliquid's weight, about an eighth of the per-IP
//! budget, so the API's own reads keep the rest, and writes at most the `HistoryMode`'s row
//! budget, so D1's daily write limit, shared by the whole account, always leaves room for the
//! account database. Every fifth minute (or while nothing is stored) it reads the catalog (40
//! weight) and applies the listing rules. It then copies the candles most overdue, for the
//! intervals the mode stores: 1 minute candles every hour and other intervals every six hours.
//!
//! Copies run forward only. A pair's first copy is its latest closed candle, and later copies
//! continue from where the last one ended, as far back as Hyperliquid still keeps. A copy that
//! does not fit the run's rows stops partway and records how far it got, so the next run goes
//! on from there. Writes are idempotent, so a failed or overlapping run is repaired by the
//! next. Between catalog runs, a run reads one state row and the copies that are due by index;
//! only while a listed pair was never copied does it read every instrument and sync record.
//! Expired candles are deleted by the daily cron (`history::expire`), not here.

use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};

use super::{HyperliquidMarket, catalog, live_horizon};
use crate::{
    clock::{DAY, Timestamp},
    market::{
        Candle, Interval, ProviderError,
        history::{Delisting, DueCopy, HistoryMode, MarketStore, StoredInstrument},
    },
    store::StoreError,
};

/// Hyperliquid weight one run may spend.
pub const SYNC_BUDGET: u32 = 150;
/// The catalog is read every this many minutes.
const CATALOG_EVERY_MINUTES: i64 = 5;
/// Weight of the two catalog requests.
const CATALOG_WEIGHT: u32 = 40;
/// A candle request costs this, plus one for every 60 candles returned.
const CANDLE_WEIGHT: u32 = 20;

/// Rows a copy writes besides its candles: the sync record and its index entry.
const SYNC_ROWS: usize = 2;
/// Copies of one interval a run asks for: more than the weight of one run pays for.
pub const DUE_PER_INTERVAL: u32 = SYNC_BUDGET / CANDLE_WEIGHT + 1;

/// How often a listed market's candles of `interval` are copied.
pub const fn cadence(interval: Interval) -> Duration {
    match interval {
        Interval::OneMinute => Duration::from_secs(60 * 60),
        _ => Duration::from_secs(6 * 60 * 60),
    }
}

/// Delisted markets are reported for this long after their delisting, so a notice that fails
/// to be sent is retried by later catalog runs.
pub const DELISTED_NOTICE_WINDOW: Duration = DAY;

/// What one run did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct SyncReport {
    /// Catalog records written.
    pub instruments: usize,
    /// On a run that read the catalog: markets delisted within `DELISTED_NOTICE_WINDOW`, so
    /// alerts on them can be told (`alerts::notify_delisted`, which sends each notice once).
    pub delisted: Vec<Delisting>,
    /// Instrument and interval pairs copied.
    pub copies: usize,
    pub candles: usize,
    /// Candle and sync rows written, the sync index included, within the mode's `row_budget`.
    pub rows: usize,
    /// Estimated Hyperliquid weight spent.
    pub weight: u32,
}

/// A step failed and was logged where it did; the run ends there.
struct Stopped;

impl From<StoreError> for Stopped {
    fn from(_: StoreError) -> Self {
        Self
    }
}

impl From<ProviderError> for Stopped {
    fn from(_: ProviderError) -> Self {
        Self
    }
}

/// The stored markets as a run knows them, and what it may take for granted.
struct Catalog {
    /// Empty when the run had no need to read them.
    records: Vec<StoredInstrument>,
    /// Every listed pair has a sync record, so an index finds the copies that are due.
    complete: bool,
    /// The run changed the stored catalog, so it is no longer the version the run read.
    saved: bool,
}

/// The copies that are due, most urgent first.
struct Due {
    copies: Vec<DueCopy>,
    /// How many of them are first copies, or 0 when the run did not look for those.
    missing: usize,
}

impl Due {
    /// Never copied first, then the longest overdue; shorter intervals leave Hyperliquid sooner.
    fn new(mut copies: Vec<DueCopy>) -> Self {
        copies.sort_by_key(|copy| (copy.synced_at, copy.interval.seconds()));
        let missing = copies
            .iter()
            .filter(|copy| copy.synced_at.is_none())
            .count();
        Self { copies, missing }
    }
}

/// The closed candles one copy asks for.
struct Span {
    start: i64,
    /// The last millisecond of the last candle.
    end: i64,
    weight: u32,
    /// Where the copy got to: now, or the end of a copy that stops partway, so the next run goes
    /// on from there.
    synced_at: Timestamp,
}

impl Span {
    /// What `copy` takes from at most `room` candles; None when nothing closed since the last.
    fn of(copy: &DueCopy, room: usize, now: Timestamp) -> Option<Self> {
        let width = copy.interval.millis();
        let now_ms = now.unix_ms();
        let forming = copy.interval.open_of(now_ms);
        // Forward only: a first copy is the latest closed candle. A later one starts again from
        // the last candle it stored, as far back as Hyperliquid keeps.
        let start = copy.synced_at.map_or(forming - width, |at| {
            (copy.interval.open_of(at.unix_ms()) - width).max(live_horizon(copy.interval, now_ms))
        });
        let closed = usize::try_from((forming - start) / width).unwrap_or(0);
        let count = closed.min(room);
        if count == 0 {
            return None;
        }
        let end = start + i64::try_from(count).unwrap_or(i64::MAX) * width - 1;
        Some(Self {
            start,
            end,
            // Hyperliquid may also send the candle before `start`.
            weight: CANDLE_WEIGHT + u32::try_from(count + 1).unwrap_or(u32::MAX).div_ceil(60),
            synced_at: if count == closed {
                now
            } else {
                Timestamp::from_unix_ms(end + 1)
            },
        })
    }

    /// Whether `candle` is one the copy asked for, and closed.
    fn holds(&self, candle: &Candle, interval: Interval, now: Timestamp) -> bool {
        let open = candle.time_ms.unix_ms();
        (self.start..=self.end).contains(&open) && open + interval.millis() <= now.unix_ms()
    }
}

impl HyperliquidMarket {
    /// One ingester run, storing what `mode` keeps. Failures are logged and end the run; the
    /// next run retries.
    pub async fn sync(&self, mode: HistoryMode) -> SyncReport {
        let mut report = SyncReport::default();
        if let Some(store) = &self.inner.store
            && self
                .run(&**store, mode, self.inner.clock.now(), &mut report)
                .await
                .is_ok()
        {
            tracing::info!(
                copies = report.copies,
                candles = report.candles,
                rows = report.rows,
                weight = report.weight,
                "market_synced"
            );
        }
        report
    }

    /// The run's steps, counted in `report` as they are done.
    async fn run(
        &self,
        store: &dyn MarketStore,
        mode: HistoryMode,
        now: Timestamp,
        report: &mut SyncReport,
    ) -> Result<(), Stopped> {
        let state = store.state().await?;
        let complete = state.complete == Some(mode);
        let catalog = self.catalog(store, complete, now, report).await?;
        let due = due_copies(store, mode, &catalog, now).await?;
        let first = self.copy(store, mode, &due.copies, now, report).await;
        // The catalog that was read is still the stored one, or nothing is recorded. A failure is
        // logged by the adapter and leaves it to the next run.
        if !catalog.complete
            && !catalog.saved
            && first == due.missing
            && !catalog.records.is_empty()
        {
            let _ = store.set_complete(mode, state.catalog).await;
        }
        Ok(())
    }

    /// Reads the stored markets when this run needs them and, when the catalog is due, brings
    /// them up to date with Hyperliquid's.
    async fn catalog(
        &self,
        store: &dyn MarketStore,
        complete: bool,
        now: Timestamp,
        report: &mut SyncReport,
    ) -> Result<Catalog, Stopped> {
        let minute = now.unix_ms().div_euclid(Interval::OneMinute.millis());
        let due = minute % CATALOG_EVERY_MINUTES == 0;
        let stored = if due || !complete {
            store.instruments().await?
        } else {
            Vec::new()
        };
        let mut catalog = Catalog {
            records: stored,
            complete,
            saved: false,
        };
        if !due && (complete || !catalog.records.is_empty()) {
            return Ok(catalog);
        }
        report.weight += CATALOG_WEIGHT;
        // A cached snapshot is at most a minute old.
        let snapshot = self
            .inner
            .snapshot()
            .await
            .inspect_err(|_| tracing::error!("market_sync_catalog_failed"))?;
        let next = catalog::reconcile(&catalog.records, &snapshot, now);
        let changed: Vec<StoredInstrument> = next
            .iter()
            .filter(|record| !catalog.records.contains(record))
            .cloned()
            .collect();
        if !changed.is_empty() {
            let listed: HashSet<_> = catalog
                .records
                .iter()
                .filter(|record| record.listed)
                .map(|record| &record.instrument.id)
                .collect();
            let gained = changed
                .iter()
                .any(|record| record.listed && !listed.contains(&record.instrument.id));
            store.save_instruments(&changed, gained).await?;
            catalog.saved = true;
            catalog.complete &= !gained;
            self.inner.forget_listing();
            report.instruments = changed.len();
            tracing::info!(changed = changed.len(), "market_catalog_synced");
        }
        report.delisted = next
            .iter()
            .filter(|record| !record.listed)
            .filter_map(|record| {
                let at = record.delisted_at?;
                (now < at + DELISTED_NOTICE_WINDOW).then(|| Delisting {
                    instrument: record.instrument.id.clone(),
                    at,
                })
            })
            .collect();
        catalog.records = next;
        Ok(catalog)
    }

    /// Copies what is due until the run's weight or rows are spent or a step fails, and returns
    /// how many were first copies.
    async fn copy(
        &self,
        store: &dyn MarketStore,
        mode: HistoryMode,
        due: &[DueCopy],
        now: Timestamp,
        report: &mut SyncReport,
    ) -> usize {
        let mut first = 0;
        for copy in due {
            let (record, interval) = (&copy.record, copy.interval);
            let room = mode.row_budget().saturating_sub(report.rows + SYNC_ROWS);
            if room == 0 {
                break;
            }
            let Some(span) = Span::of(copy, room, now) else {
                continue;
            };
            if report.weight + span.weight > SYNC_BUDGET {
                // A smaller copy may still fit.
                continue;
            }
            report.weight += span.weight;
            let Ok(mut candles) = self
                .inner
                .candles(&record.coin, interval, span.start, span.end)
                .await
            else {
                // Logged by the transport; Hyperliquid is likely refusing, so stop here.
                tracing::error!("market_sync_candles_failed");
                break;
            };
            candles.retain(|candle| span.holds(candle, interval, now));
            if store
                .save_candles(&record.instrument.id, interval, &candles, span.synced_at)
                .await
                .is_err()
            {
                break;
            }
            report.copies += 1;
            report.candles += candles.len();
            report.rows += SYNC_ROWS + candles.len();
            first += usize::from(copy.synced_at.is_none());
        }
        first
    }
}

/// The copies that are due of what `mode` stores: found by index once every pair has a sync
/// record, otherwise by going through every pair.
async fn due_copies(
    store: &dyn MarketStore,
    mode: HistoryMode,
    catalog: &Catalog,
    now: Timestamp,
) -> Result<Due, Stopped> {
    let stored = Interval::ALL
        .iter()
        .copied()
        .filter(|interval| mode.stores(*interval));
    if catalog.complete {
        let overdue: Vec<_> = stored
            .map(|interval| (interval, now - cadence(interval)))
            .collect();
        return Ok(Due::new(store.due_syncs(&overdue, DUE_PER_INTERVAL).await?));
    }
    let synced: HashMap<_, _> = store
        .syncs()
        .await?
        .into_iter()
        .map(|sync| ((sync.instrument, sync.interval), sync.synced_at))
        .collect();
    let listed = catalog.records.iter().filter(|record| record.listed);
    let copies = listed
        .flat_map(|record| stored.clone().map(move |interval| (record, interval)))
        .map(|(record, interval)| DueCopy {
            synced_at: synced
                .get(&(record.instrument.id.clone(), interval))
                .copied(),
            record: record.clone(),
            interval,
        })
        .filter(|copy| {
            copy.synced_at
                .is_none_or(|at| at + cadence(copy.interval) <= now)
        })
        .collect();
    Ok(Due::new(copies))
}
