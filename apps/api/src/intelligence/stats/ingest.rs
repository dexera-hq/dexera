//! The statistics run: one tracked market a run, the next in turn after the cursor's, on the
//! market cron's statistics slots (`worker_entry`). It reads the market's daily and hourly candles
//! from the configured market data provider (two requests), computes (`compute`), and replaces
//! the market's row with the source's state in one batch: two rows a run. A market the provider
//! cannot read keeps its last statistics; the next run moves on.

use super::{
    compute::{self, Inputs},
    store::StatsStore,
};
use crate::{
    clock::Timestamp,
    intelligence::{
        SourceId, SourceStatus,
        lexicon::TRACKED,
        source::{Licence, SourceDescriptor, SourceState},
    },
    market::{InstrumentId, Interval, MarketData},
};

/// Daily candles read: every day since the market listed, about four years at most.
pub const DAILY_CANDLES: u32 = 1_500;
/// Hourly candles read: about 83 days, enough for each hour of the day to have as many samples.
pub const HOURLY_CANDLES: u32 = 2_000;
/// Rows a run writes: the market's statistics and the source's state.
pub const ROWS_PER_RUN: usize = 2;

pub const CANDLES: SourceDescriptor = SourceDescriptor {
    id: SourceId::Candles,
    name: "Dexera's candles",
    home_url: "https://usedexera.com/",
    licence: Licence {
        terms_url: "https://usedexera.com/",
        note: "Computed by Dexera from the market candles it already serves. Only the statistics are stored.",
    },
};

/// Rows the statistics write in a day at most.
pub const fn rows_per_day(runs_per_day: usize) -> usize {
    ROWS_PER_RUN * runs_per_day
}

/// What one run did, for the log and tests.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatsReport {
    pub instrument: Option<InstrumentId>,
    pub status: Option<SourceStatus>,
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

/// One run: the next market's statistics.
pub async fn run(market: &dyn MarketData, store: &dyn StatsStore, now: Timestamp) -> StatsReport {
    let mut report = StatsReport {
        instrument: None,
        status: None,
        stored: false,
    };
    let Ok(previous) = store.source_state(SourceId::Candles).await else {
        tracing::error!("stats_state_unreadable");
        return report;
    };
    let mut state = SourceState::starting(previous, SourceId::Candles, now);
    let instrument = next_market(state.cursor::<InstrumentId>().as_ref());
    report.instrument = Some(instrument.clone());
    state.set_cursor(&instrument);
    let daily = market
        .candles(&instrument, Interval::OneDay, None, DAILY_CANDLES)
        .await;
    let hourly = market
        .candles(&instrument, Interval::OneHour, None, HOURLY_CANDLES)
        .await;
    let (status, stats) = match (daily, hourly) {
        (Ok(Some(daily)), Ok(hourly)) => {
            let hourly = hourly.unwrap_or_default();
            let stats = compute::compute(&Inputs {
                instrument: instrument.clone(),
                daily: &daily,
                hourly: &hourly,
                now,
            });
            (
                if stats.is_some() {
                    SourceStatus::Fresh
                } else {
                    SourceStatus::Unchanged
                },
                stats,
            )
        }
        // Not listed: nothing to compute, which is not a failure.
        (Ok(None), _) => (SourceStatus::Unchanged, None),
        _ => (SourceStatus::Unreachable, None),
    };
    if stats.is_some() {
        state.changed_at = Some(now);
        state.day_items = state.day_items.saturating_add(1);
    }
    state.finish(status);
    report.status = Some(status);
    if store.save(&state, stats.as_ref()).await.is_err() {
        tracing::error!(instrument = instrument.as_str(), "stats_save_failed");
        report.status = None;
        return report;
    }
    report.stored = stats.is_some();
    if status.is_healthy() {
        tracing::info!(
            instrument = instrument.as_str(),
            status = status.as_str(),
            stored = report.stored,
            "stats_computed"
        );
    } else {
        tracing::warn!(
            instrument = instrument.as_str(),
            failures = state.failures,
            "stats_source_failed"
        );
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markets_are_computed_in_turn() {
        let first = next_market(None);
        assert_eq!(first, TRACKED[0].id());
        assert_eq!(next_market(Some(&first)), TRACKED[1].id());
        let last = TRACKED[TRACKED.len() - 1].id();
        assert_eq!(next_market(Some(&last)), first);
        let untracked = InstrumentId::parse("NOPE-PERP").unwrap();
        assert_eq!(next_market(Some(&untracked)), first);
    }
}
