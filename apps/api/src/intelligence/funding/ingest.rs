//! The funding run: one tracked market a run, the next in turn after the cursor's, on the market
//! cron's funding slots (`worker_entry`).
//!
//! A run reads the source's state and the market's stored rates (two reads), then asks the market
//! data provider for the hours after the latest stored (the latest `FUNDING_PAGE` on a first run),
//! and, while the history does not reach `KEPT_DAYS` back, for up to `FUNDING_PAGE` hours before
//! the first stored, plus eight daily candles for the week's price change: three requests at most.
//! Every settlement is checked (finite, within `MAX_RATE`, inside the hours asked for, not ahead of
//! now); one that fails is counted and left out. It replaces the market's row and records the state
//! in one batch: two rows a run. A provider that cannot be read leaves the stored rates as they
//! are, and the next run moves on.

use super::{FundingSeries, KEPT_HOURS, MAX_RATE, STEP_MS, compute, hour_of, store::FundingStore};
use crate::{
    clock::Timestamp,
    intelligence::{
        SourceId, SourceStatus,
        lexicon::TRACKED,
        source::{Licence, SourceDescriptor, SourceState},
    },
    market::{FUNDING_PAGE, FundingPage, InstrumentId, Interval, MarketData},
};

/// Rows a run writes: the market's row and the source's state.
pub const ROWS_PER_RUN: usize = 2;
/// Requests a run makes at most: new hours, older hours and the week's candles.
pub const REQUESTS_PER_RUN: usize = 3;
/// Daily candles read for the week's price change.
const WEEK_CANDLES: u32 = 8;

pub const FUNDING: SourceDescriptor = SourceDescriptor {
    id: SourceId::Funding,
    name: "Market data provider funding",
    home_url: "https://hyperliquid.xyz/",
    licence: Licence {
        terms_url: "https://hyperliquid.gitbook.io/hyperliquid-docs/",
        note: "Hourly funding settlements read from the market data provider Dexera already serves (ADR 0011). Dexera keeps the rates of the last 90 days and computes everything else from them.",
    },
};

/// Rows the funding runs write in a day at most.
pub const fn rows_per_day(runs_per_day: usize) -> usize {
    ROWS_PER_RUN * runs_per_day
}

/// What one run did, for the log and tests.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FundingReport {
    pub instrument: Option<InstrumentId>,
    pub status: Option<SourceStatus>,
    /// Settlements read and kept, new or not.
    pub read: usize,
    pub invalid: usize,
    /// Whether it asked for hours before the first stored.
    pub backfilled: bool,
    pub stored: bool,
}

/// The market after `last`, in `TRACKED` order; the first without one, or when `last` is no
/// longer tracked.
fn next_market(last: Option<&InstrumentId>) -> InstrumentId {
    let index = last
        .and_then(|last| {
            TRACKED
                .iter()
                .position(|market| market.instrument == last.as_str())
        })
        .map_or(0, |last| (last + 1) % TRACKED.len());
    TRACKED[index].id()
}

/// The settlements of `page` inside `[start, end]` and not after `now`, by hour; the rest counted.
fn checked(
    page: FundingPage,
    start: i64,
    end: i64,
    now: Timestamp,
    report: &mut FundingReport,
) -> Vec<(i64, f64)> {
    report.invalid += page.invalid;
    let mut points = Vec::with_capacity(page.points.len());
    for point in page.points {
        let hour = hour_of(point.time_ms);
        if point.rate.is_finite()
            && point.rate.abs() <= MAX_RATE
            && (start..=end).contains(&hour)
            && point.time_ms <= now
        {
            points.push((hour, point.rate));
        } else {
            report.invalid += 1;
        }
    }
    report.read += points.len();
    points
}

/// One run: the next market's funding.
pub async fn run(
    market: &dyn MarketData,
    store: &dyn FundingStore,
    now: Timestamp,
) -> FundingReport {
    let mut report = FundingReport::default();
    let Ok(previous) = store.source_state(SourceId::Funding).await else {
        tracing::error!("funding_state_unreadable");
        return report;
    };
    let mut state = SourceState::starting(previous, SourceId::Funding, now);
    let instrument = next_market(state.cursor::<InstrumentId>().as_ref());
    report.instrument = Some(instrument.clone());
    state.set_cursor(&instrument);
    let Ok(stored) = store.history(&instrument).await else {
        tracing::error!(instrument = instrument.as_str(), "funding_unreadable");
        return report;
    };
    let stored = stored
        .map(|(series, _)| series)
        .filter(FundingSeries::is_whole);
    let page = i64::from(FUNDING_PAGE);
    let now_hour = hour_of(now);
    let horizon = now_hour - (KEPT_HOURS as i64 - 1) * STEP_MS;
    let since = stored
        .as_ref()
        .and_then(FundingSeries::last_hour)
        .map_or(now_hour - (page - 1) * STEP_MS, |last| last + STEP_MS)
        .max(horizon);
    let mut points = Vec::new();
    let status = match market
        .funding_history(
            &instrument,
            Timestamp::from_unix_ms(since),
            Timestamp::from_unix_ms(now_hour + STEP_MS - 1),
        )
        .await
    {
        Err(_) => SourceStatus::Unreachable,
        // Not a listed perpetual: nothing to read, which is not a failure.
        Ok(None) => SourceStatus::Unchanged,
        Ok(Some(newer)) => {
            points = checked(newer, since, now_hour, now, &mut report);
            // Older hours while the history does not reach back far enough.
            let first = points
                .first()
                .map(|(hour, _)| *hour)
                .into_iter()
                .chain(stored.as_ref().and_then(FundingSeries::first_hour))
                .min();
            let mut failed = false;
            if let Some(first) = first.filter(|first| *first > horizon) {
                let from = (first - page * STEP_MS).max(horizon);
                report.backfilled = true;
                match market
                    .funding_history(
                        &instrument,
                        Timestamp::from_unix_ms(from),
                        Timestamp::from_unix_ms(first - 1),
                    )
                    .await
                {
                    Ok(Some(older)) => {
                        points.extend(checked(older, from, first - STEP_MS, now, &mut report));
                    }
                    Ok(None) => {}
                    Err(_) => failed = true,
                }
            }
            if failed || report.invalid > 0 {
                SourceStatus::Partial
            } else if report.read > 0 {
                SourceStatus::Fresh
            } else {
                SourceStatus::Unchanged
            }
        }
    };
    let mut record = None;
    if status.is_healthy() && (report.read > 0 || stored.is_some()) {
        let price = match market
            .candles(&instrument, Interval::OneDay, None, WEEK_CANDLES)
            .await
        {
            Ok(Some(daily)) => compute::week_change(&daily),
            _ => None,
        };
        record = FundingSeries::merge(instrument.clone(), stored.as_ref(), &points, horizon)
            .and_then(|series| {
                let summary = compute::summarize(&series, price, now)?;
                Some((series, summary))
            });
    }
    if report.read > 0 {
        state.changed_at = Some(now);
        state.day_items = state.day_items.saturating_add(1);
    }
    state.finish(status);
    report.status = Some(status);
    if store
        .save(
            &state,
            record.as_ref().map(|(series, summary)| (series, summary)),
        )
        .await
        .is_err()
    {
        tracing::error!(instrument = instrument.as_str(), "funding_save_failed");
        report.status = None;
        return report;
    }
    report.stored = record.is_some();
    if status.is_healthy() {
        tracing::info!(
            instrument = instrument.as_str(),
            status = status.as_str(),
            read = report.read,
            invalid = report.invalid,
            backfilled = report.backfilled,
            "funding_ingested"
        );
    } else {
        tracing::warn!(
            instrument = instrument.as_str(),
            failures = state.failures,
            "funding_source_failed"
        );
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markets_are_read_in_turn() {
        let first = next_market(None);
        assert_eq!(first, TRACKED[0].id());
        assert_eq!(next_market(Some(&first)), TRACKED[1].id());
        let last = TRACKED[TRACKED.len() - 1].id();
        assert_eq!(next_market(Some(&last)), first);
    }
}
