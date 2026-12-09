//! The job that evaluates every armed alert once a minute (ADR 0023), in the market cron's
//! invocation before the minute's own job (`budget::Job::every_minute`).
//!
//! A run first groups the armed alerts of every account by market, metric and side, from an index
//! alone (`AlertStore::armed_groups`). It reads the tickers of those markets in one shared read
//! (`MarketData::tickers`) and, for price alerts, the closed minute's high and low
//! (`evaluate_minute`). Those come from the minute's 1m candle, one request a market
//! (`candleSnapshot` on Hyperliquid, 20 of its 1,200 weight a minute an IP), so a run reads at
//! most `MAX_RANGE_READS` of them: the markets whose nearest price level is closest to their
//! price, where a spike is likeliest to cross one. A price alert on any other market is
//! evaluated at its current price, as the other metrics always are. The run then reads only the
//! alerts whose state may change (`AlertStore::due`): a level the minute reached on the side the
//! alert could cross to, no side yet, or an expiry. A quiet minute reads no alert row, so its cost
//! hardly grows with the number of alerts. The rules decide on each alert read; a run writes only
//! alerts whose state changed, at most `MAX_WRITES`, the least recently changed first, so what
//! waits is evaluated again next minute. With no ticker at all while alerts are armed, it writes
//! nothing: the market data source is down, and the next run tries again.

use std::collections::{HashMap, HashSet};

use futures_util::future;

use super::{
    AlertMetric, AlertSide, Evaluated, MinuteRange, Reading, evaluate_minute,
    store::{AlertStore, ArmedGroup, LevelBounds},
};
use crate::{
    budget::{ROWS_PER_CHANGE, ROWS_PER_TRIGGER},
    clock::Timestamp,
    market::{InstrumentId, Interval, MarketData, Ticker},
    store::StoreError,
};

/// Groups of armed alerts one run reads at most, by market, metric and side: every listed market
/// four metrics over, with each side and none. A run that reads this many logs it, since the
/// alerts of the rest wait for their expiry.
pub const MAX_GROUPS: u32 = 4_000;
/// Alerts one run reads to evaluate at most. A run that reads this many logs it; the rest are read
/// next minute, the least recently changed first.
pub const MAX_DUE: u32 = 1_000;
/// Markets whose minute high and low one run reads at most: 400 of Hyperliquid's 1,200 weight a
/// minute, beside the ingester's 150 and the tickers' 42.
pub const MAX_RANGE_READS: usize = 20;
/// Alerts one run writes at most: one D1 query each, within the invocation's 1,000 that the
/// ingester shares.
pub const MAX_WRITES: usize = 250;

/// What one run did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Report {
    /// Armed alerts, counted from their groups.
    pub armed: u64,
    /// Alerts whose state might change, read and evaluated.
    pub due: usize,
    /// Markets whose minute high and low were read.
    pub ranges: usize,
    /// Alerts that fired, with their notification.
    pub triggered: u64,
    /// Other changes written: a side that moved, an expiry.
    pub changed: u64,
    /// Changes left for the next run, past `MAX_WRITES`.
    pub deferred: usize,
    /// No ticker could be read, so nothing was evaluated.
    pub blind: bool,
}

impl Report {
    /// Rows written to the account database, at each write's bound.
    pub const fn rows(&self) -> u64 {
        self.triggered * ROWS_PER_TRIGGER + self.changed * ROWS_PER_CHANGE
    }
}

/// The open of the closed minute a run scheduled at `scheduled` reads the range of: the minute
/// before the one it runs in.
pub fn range_minute(scheduled: Timestamp) -> Timestamp {
    let open = Interval::OneMinute.open_of(scheduled.unix_ms());
    Timestamp::from_unix_ms(open - Interval::OneMinute.millis())
}

/// Evaluates every armed alert at `now` and writes what changed. `scheduled` is the minute the run
/// was scheduled for, whose previous minute's range it reads. Fails only when the alerts cannot be
/// read; a failed write stops the run with what it wrote so far, and what it did not write is
/// evaluated again next minute.
pub async fn run(
    store: &dyn AlertStore,
    market: &dyn MarketData,
    scheduled: Timestamp,
    now: Timestamp,
) -> Result<Report, StoreError> {
    let groups = store.armed_groups(MAX_GROUPS).await?;
    let mut report = Report {
        armed: groups.iter().map(|group| u64::from(group.count)).sum(),
        ..Report::default()
    };
    if groups.is_empty() {
        return Ok(report);
    }
    if groups.len() >= MAX_GROUPS as usize {
        tracing::warn!(groups = groups.len(), "alert_job_groups_full");
    }
    let instruments: Vec<InstrumentId> = groups
        .iter()
        .map(|group| group.instrument.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let tickers = market.tickers(&instruments).await;
    if tickers.is_empty() {
        report.blind = true;
        tracing::error!(armed = report.armed, "alert_job_blind");
        return Ok(report);
    }
    let minute = range_minute(scheduled);
    let ranges = ranges(market, &groups, &tickers, minute).await;
    report.ranges = ranges.len();
    let reading = |instrument: &InstrumentId, metric: AlertMetric| Reading {
        value: tickers
            .get(instrument)
            .and_then(|ticker| metric.value(ticker)),
        range: (metric == AlertMetric::Price)
            .then(|| ranges.get(instrument).copied())
            .flatten(),
    };
    let due = store.due(&bounds(&groups, &reading), now, MAX_DUE).await?;
    report.due = due.len();
    if due.len() >= MAX_DUE as usize {
        tracing::warn!(due = due.len(), "alert_job_due_full");
    }
    let changes: Vec<Evaluated> = due
        .iter()
        .filter_map(|alert| {
            let definition = &alert.definition;
            evaluate_minute(
                alert,
                reading(&definition.instrument, definition.metric),
                now,
            )
        })
        .collect();
    report.deferred = changes.len().saturating_sub(MAX_WRITES);
    for Evaluated { record, fired } in changes.into_iter().take(MAX_WRITES) {
        let notice = fired.map(|value| record.notice(value));
        let Ok(written) = store.update_alert(&record, notice.as_ref()).await else {
            // The adapter logs why; what is left is evaluated again next minute.
            tracing::error!("alert_job_write_failed");
            break;
        };
        if !written {
            // Another run, or the person, changed it first.
            continue;
        }
        if fired.is_some() {
            report.triggered += 1;
            tracing::info!(
                condition = record.definition.condition.as_str(),
                "alert_triggered"
            );
        } else {
            report.changed += 1;
        }
    }
    tracing::info!(
        armed = report.armed,
        due = report.due,
        ranges = report.ranges,
        triggered = report.triggered,
        changed = report.changed,
        deferred = report.deferred,
        "alert_job_ran"
    );
    Ok(report)
}

/// The bounds of each market and metric whose values this minute reach a level on the side its
/// alerts could cross to: from the lowest to the highest of the minute's range and the current
/// value. A market and metric with no value has none, so only expiry changes its alerts.
fn bounds(
    groups: &[ArmedGroup],
    reading: &impl Fn(&InstrumentId, AlertMetric) -> Reading,
) -> Vec<LevelBounds> {
    let mut bounds: Vec<LevelBounds> = Vec::new();
    for group in groups {
        let Some(side) = group.side else {
            // Alerts with no side are read whatever their level.
            continue;
        };
        let reading = reading(&group.instrument, group.metric);
        let Some(value) = reading.value else {
            continue;
        };
        let (low, high) = reading.range.map_or((value, value), |range| {
            (range.low.min(value), range.high.max(value))
        });
        let reach = LevelBounds {
            instrument: group.instrument.clone(),
            metric: group.metric,
            low,
            high,
        };
        let reached = match side {
            AlertSide::Below => reach.reach(side, group.lowest),
            AlertSide::Above => reach.reach(side, group.highest),
        };
        if reached
            && !bounds.iter().any(|bounds| {
                bounds.instrument == group.instrument && bounds.metric == group.metric
            })
        {
            bounds.push(reach);
        }
    }
    bounds
}

/// The closed minute's high and low of the markets where a price alert is closest to its level,
/// at most `MAX_RANGE_READS` of them. A market whose candle cannot be read, or has none for that
/// minute, is left out: its alerts are evaluated at their current price.
async fn ranges(
    market: &dyn MarketData,
    groups: &[ArmedGroup],
    tickers: &HashMap<InstrumentId, Ticker>,
    minute: Timestamp,
) -> HashMap<InstrumentId, MinuteRange> {
    // Each market's nearest price level, relative to its price.
    let mut nearest: HashMap<&InstrumentId, f64> = HashMap::new();
    for group in groups
        .iter()
        .filter(|group| group.metric == AlertMetric::Price)
    {
        let instrument = &group.instrument;
        let Some(price) = tickers.get(instrument).map(|ticker| ticker.last) else {
            continue;
        };
        let distance = ((group.lowest - price).abs()).min((group.highest - price).abs()) / price;
        nearest
            .entry(instrument)
            .and_modify(|nearest| *nearest = nearest.min(distance))
            .or_insert(distance);
    }
    let mut closest: Vec<(&InstrumentId, f64)> = nearest.into_iter().collect();
    closest.sort_by(|a, b| {
        a.1.total_cmp(&b.1)
            .then_with(|| a.0.as_str().cmp(b.0.as_str()))
    });
    closest.truncate(MAX_RANGE_READS);
    let before = Some(Timestamp::from_unix_ms(
        minute.unix_ms() + Interval::OneMinute.millis(),
    ));
    future::join_all(closest.into_iter().map(|(instrument, _)| async move {
        let candles = market
            .candles(instrument, Interval::OneMinute, before, 1)
            .await
            .ok()
            .flatten()?;
        let candle = candles.last().filter(|candle| candle.time_ms == minute)?;
        Some((
            instrument.clone(),
            MinuteRange {
                open: minute,
                high: candle.high,
                low: candle.low,
            },
        ))
    }))
    .await
    .into_iter()
    .flatten()
    .collect()
}
