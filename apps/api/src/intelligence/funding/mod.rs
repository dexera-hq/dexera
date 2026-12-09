//! Funding history: what longs and shorts have paid each other on Dexera's perpetuals, hour by
//! hour, over the last 90 days, and what that says about leverage on the venue itself ([ADR 0020],
//! the first of its ranked future sources).
//!
//! A source of kind `funding`: one tracked market a run, on the market cron's funding slots, each
//! run the next market in turn (`ingest`), from the configured market data provider, so the local
//! mock has funding too. A market's hourly rates are kept compactly in one row with the summary
//! computed from them (`compute`): its latest rate against its 7, 30 and 90 day history, how long
//! it has been one sign, whether the crowd pays to be long or short, and whether funding moves
//! against the price. The first runs fill the latest 500 hours and backfill 500 more a run until 90
//! days are there. Like everything in Intelligence it is context, never a trading signal.
//!
//! [ADR 0020]: ../../../../../docs/decisions/0020-market-context-sources.md

pub mod compute;
pub mod ingest;
pub mod store;

use std::{collections::BTreeMap, sync::Arc, time::Duration};

use axum::{
    Json,
    extract::{Path, State, rejection::PathRejection},
    http::HeaderMap,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use self::store::FundingStore;
use super::{CONTEXT_TTL, cache::Kept, lexicon, numbers::round2, positioning::Crowding};
use crate::{
    AppState, auth,
    clock::{DAY, Timestamp, hours},
    error::{ApiError, ErrorResponse},
    market::{FUNDING_INTERVAL, InstrumentId, funding_floor},
    schema::wire_enum,
};

/// The version of the summaries, stored with each market's.
pub const MODEL_VERSION: &str = "funding-1";
/// One settlement interval, in milliseconds: every hour on Hyperliquid.
pub const STEP_MS: i64 = FUNDING_INTERVAL.as_millis() as i64;
/// Settlements in a day.
pub const STEPS_PER_DAY: i64 = DAY.as_millis() as i64 / STEP_MS;
/// The week and the month a market's funding is read by, and the days of rates kept per market,
/// its longest window.
pub const WEEK_DAYS: u16 = 7;
pub const MONTH_DAYS: u16 = 30;
pub const KEPT_DAYS: u16 = 90;
/// Settlements kept per market.
pub const KEPT_HOURS: usize = KEPT_DAYS as usize * STEPS_PER_DAY as usize;
/// The windows the latest rate is weighed against, in days, shortest first.
pub const WINDOWS: [u16; 3] = [WEEK_DAYS, MONTH_DAYS, KEPT_DAYS];
/// After this long without a new settlement stored, a market's funding is stale: a market is
/// read about every 12 hours.
pub const STALE_AFTER: Duration = hours(36);
/// The largest rate an hour believed, either way: Hyperliquid caps funding at 4% an hour.
pub const MAX_RATE: f64 = 0.04;
/// Hours in a year, for annualizing an hourly rate.
const HOURS_PER_YEAR: f64 = 24.0 * 365.0;
/// From these percentiles of the last 90 days, and these annualized rates, the crowd pays a lot
/// to be long (or short).
pub const CROWDED_PERCENTILE: u8 = 95;
pub const LEANING_PERCENTILE: u8 = 80;
pub const CROWDED_LONG_APR: f64 = 30.0;
pub const LEANING_LONG_APR: f64 = 15.0;
pub const CROWDED_SHORT_APR: f64 = -10.0;
/// Days of daily means a summary carries.
pub const RECENT_DAYS: usize = 30;
/// Hours of history before the crowding is read at all: a week.
pub const MIN_CROWDING_HOURS: u32 = WEEK_DAYS as u32 * STEPS_PER_DAY as u32;
/// Hours on the crowded side from which the outlook weighs a crowding more: three days.
pub const HELD_STREAK_HOURS: u32 = 3 * STEPS_PER_DAY as u32;
/// A week's price change at least this large, in percent, either way...
pub const DIVERGENCE_PRICE_PCT: f64 = 3.0;
/// ...against a week's funding that moved at least this far from its month the other way, in
/// annualized percentage points, is a divergence.
pub const DIVERGENCE_FUNDING_APR: f64 = 2.0;

wire_enum! {
    /// Which side has been paying.
    FundingSide {
        /// Longs pay shorts.
        Positive = "positive",
        /// Shorts pay longs.
        Negative = "negative",
        Flat = "flat",
    }
}

wire_enum! {
    /// Whether funding moved against the price over the last week.
    FundingDivergence {
        None = "none",
        /// The price rose while funding fell: the move was not bought with leverage.
        PriceUpFundingDown = "price_up_funding_down",
        /// The price fell while funding rose: longs added into the fall.
        PriceDownFundingUp = "price_down_funding_up",
    }
}

/// An hourly rate as a yearly percentage.
pub fn annualized(rate: f64) -> f64 {
    rate * HOURS_PER_YEAR * 100.0
}

/// The settlement hour a provider's time falls in.
pub const fn hour_of(time: Timestamp) -> i64 {
    funding_floor(time).unix_ms()
}

/// Whether an hourly rate can be believed: finite and within `MAX_RATE` either way.
pub fn is_valid_rate(rate: f64) -> bool {
    rate.is_finite() && rate.abs() <= MAX_RATE
}

/// A market's hourly rates as stored: from the hour `start_ms`, one a step, None for an hour the
/// provider had no settlement for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FundingSeries {
    pub instrument: InstrumentId,
    pub start_ms: Timestamp,
    pub rates: Vec<Option<f64>>,
}

impl FundingSeries {
    /// The hour of the rate at `index`.
    const fn hour_at(&self, index: usize) -> i64 {
        self.start_ms.unix_ms() + index as i64 * STEP_MS
    }

    /// The hour of the first and last settlement held.
    pub fn first_hour(&self) -> Option<i64> {
        Some(self.hour_at(self.rates.iter().position(Option::is_some)?))
    }

    pub fn last_hour(&self) -> Option<i64> {
        Some(self.hour_at(self.rates.iter().rposition(Option::is_some)?))
    }

    /// The latest settlement: its hour and rate.
    pub fn latest(&self) -> Option<(Timestamp, f64)> {
        let index = self.rates.iter().rposition(Option::is_some)?;
        Some((
            Timestamp::from_unix_ms(self.hour_at(index)),
            self.rates[index]?,
        ))
    }

    /// Every settlement held, by hour, oldest first.
    fn by_hour(&self) -> impl Iterator<Item = (i64, f64)> + '_ {
        self.rates
            .iter()
            .enumerate()
            .filter_map(|(index, rate)| Some((self.hour_at(index), (*rate)?)))
    }

    /// `previous`'s settlements with `points` (hour, rate) added, a later reading of an hour
    /// replacing an earlier one, from `horizon` (an hour) on and at most `KEPT_HOURS` of them.
    pub fn merge(
        instrument: InstrumentId,
        previous: Option<&Self>,
        points: &[(i64, f64)],
        horizon: i64,
    ) -> Option<Self> {
        let mut hours: BTreeMap<i64, f64> = previous
            .map(|series| series.by_hour().collect())
            .unwrap_or_default();
        hours.extend(points.iter().copied());
        let last = *hours.keys().next_back()?;
        let floor = horizon.max(last - (KEPT_HOURS as i64 - 1) * STEP_MS);
        let first = *hours.range(floor..).next()?.0;
        let slots = usize::try_from((last - first) / STEP_MS + 1).ok()?;
        let mut rates = vec![None; slots];
        for (hour, rate) in hours.range(first..) {
            rates[usize::try_from((hour - first) / STEP_MS).ok()?] = Some(*rate);
        }
        Some(Self {
            instrument,
            start_ms: Timestamp::from_unix_ms(first),
            rates,
        })
    }

    /// Whether a stored series has the shape runs write.
    pub fn is_whole(&self) -> bool {
        self.start_ms.unix_ms().rem_euclid(STEP_MS) == 0
            && self.rates.len() <= KEPT_HOURS
            && self.rates.iter().flatten().all(|rate| is_valid_rate(*rate))
    }
}

/// The latest rate against one window of history before it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct FundingWindow {
    /// 7, 30 or 90.
    pub days: u16,
    /// Settlements in it; fewer than `days * 24` while the history fills.
    pub hours: u32,
    /// Annualized, in percent.
    pub mean_apr_pct: f64,
    pub min_apr_pct: f64,
    pub max_apr_pct: f64,
    /// Where the latest rate sits among the window's, 0 to 100.
    #[schema(minimum = 0, maximum = 100)]
    pub percentile: u8,
    /// Share of its hours longs paid, 0 to 100.
    #[schema(minimum = 0, maximum = 100)]
    pub positive_share: u8,
}

/// How long funding has been the sign it is now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct FundingStreak {
    pub side: FundingSide,
    pub hours: u32,
}

/// One market's funding, summarized when it was read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct FundingSummary {
    pub instrument: InstrumentId,
    pub model: String,
    pub computed_at_ms: Timestamp,
    /// The hour of the latest settlement.
    pub latest_ms: Timestamp,
    /// The latest hourly rate, as a ratio.
    pub latest_rate: f64,
    pub latest_apr_pct: f64,
    /// 7, 30 and 90 days, those with any history.
    /// Shortest first; `FundingSummary::longest` is the history's whole.
    pub windows: Vec<FundingWindow>,
    pub streak: FundingStreak,
    /// Whether the crowd pays a lot to be one side, from the latest rate against 90 days.
    pub crowding: Crowding,
    /// The last week's mean against the last month's, annualized percentage points.
    pub trend_apr_pct: f64,
    /// The price's change over the last seven days, when the provider had it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub price_change_7d_pct: Option<f64>,
    pub divergence: FundingDivergence,
    /// The first settlement held.
    pub first_ms: Timestamp,
    /// The mean of each of the last `RECENT_DAYS` days (UTC) with settlements, annualized, oldest
    /// first: the overview's sparkline.
    pub daily_apr_pct: Vec<f64>,
}

impl FundingSummary {
    pub fn is_stale(&self, now: Timestamp) -> bool {
        self.latest_ms + STALE_AFTER < now
    }

    pub fn window(&self, days: u16) -> Option<&FundingWindow> {
        window_of(&self.windows, days)
    }

    /// The longest window there is: `KEPT_DAYS` once the history is full.
    pub fn longest(&self) -> Option<&FundingWindow> {
        self.windows.last()
    }
}

/// The window over `days` among `windows`, if the history holds one.
fn window_of(windows: &[FundingWindow], days: u16) -> Option<&FundingWindow> {
    windows.iter().find(|window| window.days == days)
}

/// One market's summary as the page reads it.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct MarketFunding {
    pub summary: FundingSummary,
    /// No settlement stored for `STALE_AFTER`: the page marks it late.
    pub stale: bool,
}

/// Every tracked market's funding read so far, in the tracked order.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FundingOverview {
    pub markets: Vec<MarketFunding>,
    pub read_at_ms: Timestamp,
}

/// One market's funding hour by hour, for its chart.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct FundingHistory {
    pub summary: FundingSummary,
    pub stale: bool,
    /// The hour of the first value.
    pub start_ms: Timestamp,
    /// Milliseconds between values: an hour.
    pub step_ms: i64,
    /// Annualized percent, two decimals; null for an hour without a settlement.
    pub apr_pct: Vec<Option<f64>>,
}

impl FundingHistory {
    fn of(series: &FundingSeries, summary: FundingSummary, now: Timestamp) -> Self {
        Self {
            stale: summary.is_stale(now),
            summary,
            start_ms: series.start_ms,
            step_ms: STEP_MS,
            apr_pct: series
                .rates
                .iter()
                .map(|rate| rate.map(|rate| round2(annualized(rate))))
                .collect(),
        }
    }
}

/// What the funding routes read from, and what an isolate keeps of it.
pub struct FundingServices {
    pub store: Arc<dyn FundingStore>,
    all: Kept<Arc<[FundingSummary]>>,
}

impl FundingServices {
    pub fn new(store: Arc<dyn FundingStore>) -> Self {
        Self {
            store,
            all: Kept::default(),
        }
    }

    /// Every market's summary, read at most once per `CONTEXT_TTL`.
    pub async fn all(&self, now: Timestamp) -> Result<Arc<[FundingSummary]>, ApiError> {
        self.all
            .get_or_load(now, CONTEXT_TTL, async {
                self.store
                    .summaries()
                    .await
                    .map(Arc::from)
                    .map_err(|_| ApiError::ContextUnavailable)
            })
            .await
    }
}

/// Every tracked market's funding: its latest rate against its history.
#[utoipa::path(
    get,
    path = "/v1/intelligence/funding",
    tag = "intelligence",
    security(("session" = [])),
    responses(
        (status = 200, description = "Every tracked market's funding read so far", body = FundingOverview),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Funding is not configured or cannot be read", body = ErrorResponse)
    )
)]
pub async fn funding(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<FundingOverview>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let services = state.intelligence()?;
    let now = services.clock.now();
    let all = services.funding()?.all(now).await?;
    let markets = lexicon::TRACKED
        .iter()
        .filter_map(|tracked| {
            let instrument = tracked.id();
            all.iter()
                .find(|summary| summary.instrument == instrument)
                .map(|summary| MarketFunding {
                    stale: summary.is_stale(now),
                    summary: summary.clone(),
                })
        })
        .collect();
    Ok(Json(FundingOverview {
        markets,
        read_at_ms: now,
    }))
}

/// One tracked market's funding over the last 90 days, hour by hour, with its summary.
#[utoipa::path(
    get,
    path = "/v1/intelligence/funding/{instrument}",
    tag = "intelligence",
    security(("session" = [])),
    params(("instrument" = InstrumentId, Path, description = "A tracked perpetual")),
    responses(
        (status = 200, description = "The market's funding history", body = FundingHistory),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "Not a tracked market, or not read yet", body = ErrorResponse),
        (status = 503, description = "Funding is not configured or cannot be read", body = ErrorResponse)
    )
)]
pub async fn funding_history(
    State(state): State<AppState>,
    headers: HeaderMap,
    instrument: Result<Path<String>, PathRejection>,
) -> Result<Json<FundingHistory>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let Path(instrument) = instrument.map_err(|_| ApiError::UnknownInstrument)?;
    let instrument = InstrumentId::parse(&instrument)
        .filter(lexicon::is_tracked)
        .ok_or(ApiError::UnknownInstrument)?;
    let services = state.intelligence()?;
    let now = services.clock.now();
    let funding = services.funding()?;
    let (series, summary) = funding
        .store
        .history(&instrument)
        .await
        .map_err(|_| ApiError::ContextUnavailable)?
        .ok_or(ApiError::UnknownMarket)?;
    Ok(Json(FundingHistory::of(&series, summary, now)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn btc() -> InstrumentId {
        InstrumentId::parse("BTC-PERP").unwrap()
    }

    #[test]
    fn a_series_merges_by_hour_and_keeps_its_window() {
        let hour = |n: i64| n * STEP_MS;
        let first = FundingSeries::merge(btc(), None, &[(hour(10), 0.1e-4), (hour(12), 0.2e-4)], 0)
            .unwrap();
        assert_eq!(first.start_ms.unix_ms(), hour(10));
        assert_eq!(first.rates, vec![Some(0.1e-4), None, Some(0.2e-4)]);
        // A later reading replaces an hour, older hours are backfilled.
        let second = FundingSeries::merge(
            btc(),
            Some(&first),
            &[(hour(8), 0.3e-4), (hour(12), 0.4e-4)],
            0,
        )
        .unwrap();
        assert_eq!(second.first_hour(), Some(hour(8)));
        assert_eq!(second.latest().unwrap().1, 0.4e-4);
        assert_eq!(second.rates.len(), 5);
        // Nothing before the horizon, and never more than `KEPT_HOURS`.
        let trimmed = FundingSeries::merge(btc(), Some(&second), &[], hour(9)).unwrap();
        assert_eq!(trimmed.first_hour(), Some(hour(10)));
        let long: Vec<_> = (0..KEPT_HOURS as i64 + 50)
            .map(|n| (hour(n), 0.1e-4))
            .collect();
        let kept = FundingSeries::merge(btc(), None, &long, 0).unwrap();
        assert_eq!(kept.rates.len(), KEPT_HOURS);
        assert_eq!(kept.first_hour(), Some(hour(50)));
        assert!(kept.is_whole());
        assert!(FundingSeries::merge(btc(), None, &[], 0).is_none());
    }

    #[test]
    fn rates_annualize_over_a_year_of_hours() {
        assert!((annualized(0.000_012_5) - 10.95).abs() < 1e-9);
        assert_eq!(
            hour_of(Timestamp::from_unix_ms(STEP_MS * 3 + 41)),
            STEP_MS * 3
        );
    }
}
