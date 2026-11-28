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
//! next. Expired candles are deleted by the daily cron (`history::expire`), not here.

use std::{collections::HashMap, time::Duration};

use super::{HyperliquidMarket, catalog, live_horizon};
use crate::{
    clock::{DAY, Timestamp},
    market::{
        Interval,
        history::{Delisting, HistoryMode, StoredInstrument},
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
    /// Candle and sync rows written, within the mode's `row_budget`.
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
        let Ok(mut records) = store.instruments().await else {
            return report;
        };
        if records.is_empty()
            || now.unix_ms().div_euclid(Interval::OneMinute.millis()) % CATALOG_EVERY_MINUTES == 0
        {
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
                if store.save_instruments(&changed).await.is_err() {
                    return report;
                }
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
        let Ok(syncs) = store.syncs().await else {
            return report;
        };
        let synced: HashMap<_, _> = syncs
            .into_iter()
            .map(|sync| ((sync.instrument, sync.interval), sync.synced_at))
            .collect();
        let mut due: Vec<(Option<Timestamp>, &StoredInstrument, Interval)> = records
            .iter()
            .filter(|record| record.listed)
            .flat_map(|record| {
                Interval::ALL
                    .iter()
                    .filter(|interval| mode.stores(**interval))
                    .map(move |&interval| (record, interval))
            })
            .filter_map(|(record, interval)| {
                let at = synced
                    .get(&(record.instrument.id.clone(), interval))
                    .copied();
                at.is_none_or(|at| at + cadence(interval) <= now)
                    .then_some((at, record, interval))
            })
            .collect();
        // Never copied first, then the longest overdue; shorter intervals leave Hyperliquid
        // sooner.
        due.sort_by_key(|(at, _, interval)| (*at, interval.seconds()));
        for (at, record, interval) in due {
            let width = interval.millis();
            let now_ms = now.unix_ms();
            let forming = interval.open_of(now_ms);
            // Forward only: a first copy is the latest closed candle. A later one starts again
            // from the last candle it stored, as far back as Hyperliquid keeps.
            let start = at.map_or(forming - width, |at| {
                (interval.open_of(at.unix_ms()) - width).max(live_horizon(interval, now_ms))
            });
            let closed = usize::try_from((forming - start) / width).unwrap_or(0);
            // The rows left, less the sync record.
            let room = mode.row_budget().saturating_sub(report.rows + 1);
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
            report.rows += 1 + copied.len();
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
