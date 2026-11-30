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
        Interval,
        history::{Delisting, DueCopy, HistoryMode, StoredInstrument},
    },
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
const DUE_PER_INTERVAL: u32 = SYNC_BUDGET / CANDLE_WEIGHT + 1;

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

impl HyperliquidMarket {
    /// One ingester run, storing what `mode` keeps. Failures are logged and end the run; the
    /// next run retries.
    pub async fn sync(&self, mode: HistoryMode) -> SyncReport {
        let mut report = SyncReport::default();
        let inner = &self.inner;
        let Some(store) = &inner.store else {
            return report;
        };
        let now = inner.clock.now();
        let Ok(state) = store.state().await else {
            return report;
        };
        // Every pair has a sync record, so an index finds the copies that are due and a run that
        // reads no catalog reads a few rows.
        let mut complete = state.complete == Some(mode);
        let catalog_run =
            now.unix_ms().div_euclid(Interval::OneMinute.millis()) % CATALOG_EVERY_MINUTES == 0;
        let mut records = Vec::new();
        if catalog_run || !complete {
            let Ok(stored) = store.instruments().await else {
                return report;
            };
            records = stored;
        }
        let mut saved = false;
        if catalog_run || (!complete && records.is_empty()) {
            report.weight += CATALOG_WEIGHT;
            // A cached snapshot is at most a minute old.
            let Ok(snapshot) = inner.snapshot().await else {
                tracing::error!("market_sync_catalog_failed");
                return report;
            };
            let next = catalog::reconcile(&records, &snapshot, now);
            let changed: Vec<StoredInstrument> = next
                .iter()
                .filter(|record| !records.contains(record))
                .cloned()
                .collect();
            if !changed.is_empty() {
                let listed: HashSet<_> = records
                    .iter()
                    .filter(|record| record.listed)
                    .map(|record| &record.instrument.id)
                    .collect();
                let gained = changed
                    .iter()
                    .any(|record| record.listed && !listed.contains(&record.instrument.id));
                if store.save_instruments(&changed, gained).await.is_err() {
                    return report;
                }
                saved = true;
                complete &= !gained;
                inner.forget_listing();
                report.instruments = changed.len();
                tracing::info!(changed = changed.len(), "market_catalog_synced");
            }
            records = next;
            report.delisted = records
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
        }
        let stored: Vec<Interval> = Interval::ALL
            .iter()
            .copied()
            .filter(|interval| mode.stores(*interval))
            .collect();
        // Pairs never copied, when this run looks for them.
        let mut missing = 0;
        let mut due = if complete {
            let overdue: Vec<_> = stored
                .iter()
                .map(|&interval| (interval, now - cadence(interval)))
                .collect();
            let Ok(due) = store.due_syncs(&overdue, DUE_PER_INTERVAL).await else {
                return report;
            };
            due
        } else {
            let Ok(syncs) = store.syncs().await else {
                return report;
            };
            let synced: HashMap<_, _> = syncs
                .into_iter()
                .map(|sync| ((sync.instrument, sync.interval), sync.synced_at))
                .collect();
            let mut due = Vec::new();
            for record in records.iter().filter(|record| record.listed) {
                for &interval in &stored {
                    let at = synced
                        .get(&(record.instrument.id.clone(), interval))
                        .copied();
                    missing += usize::from(at.is_none());
                    if at.is_none_or(|at| at + cadence(interval) <= now) {
                        due.push(DueCopy {
                            synced_at: at,
                            record: record.clone(),
                            interval,
                        });
                    }
                }
            }
            due
        };
        // Never copied first, then the longest overdue; shorter intervals leave Hyperliquid
        // sooner.
        due.sort_by_key(|copy| (copy.synced_at, copy.interval.seconds()));
        for copy in &due {
            let (at, record, interval) = (copy.synced_at, &copy.record, copy.interval);
            let width = interval.millis();
            let now_ms = now.unix_ms();
            let forming = interval.open_of(now_ms);
            // Forward only: a first copy is the latest closed candle. A later one starts again
            // from the last candle it stored, as far back as Hyperliquid keeps.
            let start = at.map_or(forming - width, |at| {
                (interval.open_of(at.unix_ms()) - width).max(live_horizon(interval, now_ms))
            });
            let closed = usize::try_from((forming - start) / width).unwrap_or(0);
            let room = mode.row_budget().saturating_sub(report.rows + SYNC_ROWS);
            if room == 0 {
                break;
            }
            let count = closed.min(room);
            if count == 0 {
                continue;
            }
            // Hyperliquid may also send the candle before `start`.
            let weight = CANDLE_WEIGHT + u32::try_from(count + 1).unwrap_or(u32::MAX).div_ceil(60);
            if report.weight + weight > SYNC_BUDGET {
                // A smaller copy may still fit.
                continue;
            }
            report.weight += weight;
            let end = start + i64::try_from(count).unwrap_or(i64::MAX) * width - 1;
            let Ok(candles) = inner.candles(&record.coin, interval, start, end).await else {
                // Logged by the transport; Hyperliquid is likely refusing, so stop here.
                tracing::error!("market_sync_candles_failed");
                break;
            };
            let copied: Vec<_> = candles
                .into_iter()
                .filter(|candle| (start..=end).contains(&candle.time_ms.unix_ms()))
                .filter(|candle| candle.time_ms.unix_ms() + width <= now_ms)
                .collect();
            // A partial copy records where it stopped, so the next run goes on from there.
            let synced_at = if count == closed {
                now
            } else {
                Timestamp::from_unix_ms(end + 1)
            };
            if store
                .save_candles(&record.instrument.id, interval, &copied, synced_at)
                .await
                .is_err()
            {
                break;
            }
            report.copies += 1;
            report.candles += copied.len();
            report.rows += SYNC_ROWS + copied.len();
            missing -= usize::from(at.is_none());
        }
        // The catalog that was read is still the stored one, or nothing is recorded. A failure is
        // logged by the adapter and leaves it to the next run.
        if !complete && !saved && missing == 0 && !records.is_empty() {
            let _ = store.set_complete(mode, state.catalog).await;
        }
        tracing::info!(
            copies = report.copies,
            candles = report.candles,
            rows = report.rows,
            weight = report.weight,
            "market_synced"
        );
        report
    }
}
