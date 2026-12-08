//! The statistics run: one tracked market a run, the next in turn after the cursor, on the market
//! cron's statistics slots (`worker_entry`). It reads the market's daily and hourly candles and
//! Bitcoin's daily ones from the configured market data provider (three requests at most), computes
//! (`compute`), and replaces the market's row with the source's state in one batch: two rows a
//! run. A market the provider cannot read keeps its last statistics; the next run moves on.

use super::{
    compute::{self, Inputs},
    store::StatsStore,
};
use crate::{
    clock::Timestamp,
    intelligence::{
        SourceId, SourceKind, SourceStatus, StoredField,
        lexicon::TRACKED,
        source::{Licence, SourceDescriptor, SourceState},
    },
    market::{InstrumentId, Interval, MarketData},
};

/// Daily candles read: every day since the market listed, about four years at most.
pub const DAILY_CANDLES: u32 = 1_500;
/// Hourly candles read: about 83 days, enough for each hour of the day to have as many samples.
pub const HOURLY_CANDLES: u32 = 2_000;
/// Bitcoin's daily candles read for correlation: 90 days and a margin.
pub const BITCOIN_CANDLES: u32 = 120;
/// Rows a run writes: the market's statistics and the source's state.
pub const ROWS_PER_RUN: usize = 2;

pub const CANDLES: SourceDescriptor = SourceDescriptor {
    id: SourceId::Candles,
    name: "Dexera's candles",
    kind: SourceKind::Candles,
    home_url: "https://usedexera.com/",
    cadence: crate::intelligence::positioning::CADENCE,
    licence: Licence {
        stores: &[StoredField::Derived],
        rewriting: false,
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

/// The market after the cursor's, in `TRACKED` order.
fn next_market(cursor: Option<&str>) -> (usize, InstrumentId) {
    let index = cursor
        .and_then(|cursor| cursor.parse::<usize>().ok())
        .map_or(0, |last| (last + 1) % TRACKED.len());
    (index, TRACKED[index].id())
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
    let (index, instrument) = next_market(state.cursor.as_deref());
    report.instrument = Some(instrument.clone());
    state.cursor = Some(index.to_string());
    let bitcoin_id = TRACKED[0].id();
    let daily = market
        .candles(&instrument, Interval::OneDay, None, DAILY_CANDLES)
        .await;
    let hourly = market
        .candles(&instrument, Interval::OneHour, None, HOURLY_CANDLES)
        .await;
    let bitcoin = if instrument == bitcoin_id {
        Ok(Some(Vec::new()))
    } else {
        market
            .candles(&bitcoin_id, Interval::OneDay, None, BITCOIN_CANDLES)
            .await
    };
    let (status, stats) = match (daily, hourly, bitcoin) {
        (Ok(Some(daily)), Ok(hourly), Ok(bitcoin)) => {
            let hourly = hourly.unwrap_or_default();
            let bitcoin = bitcoin.unwrap_or_default();
            let stats = compute::compute(&Inputs {
                instrument: instrument.clone(),
                daily: &daily,
                hourly: &hourly,
                bitcoin: &bitcoin,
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
        (Ok(None), _, _) => (SourceStatus::Unchanged, None),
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
