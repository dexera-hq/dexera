//! Market statistics Dexera computes from its own candles: seasonality (returns by calendar
//! month, weekday and UTC hour, the average path of a year and where this year is on it),
//! realized volatility against its own year, correlation with Bitcoin and the year's range
//! ([ADR 0020]).
//!
//! A source of kind `candles`: one market a run, on the market cron's statistics slots, each run
//! the next tracked market in turn (`ingest`), from the configured market data provider, so the
//! local mock computes them too. One row per market is kept and replaced (`store`). Like
//! everything in Intelligence it is context, never a trading signal.
//!
//! [ADR 0020]: ../../../../../docs/decisions/0020-market-context-sources.md

pub mod compute;
pub mod ingest;
pub mod store;

use std::{
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use axum::{
    Json,
    extract::{Path, State, rejection::PathRejection},
    http::HeaderMap,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use self::store::StatsStore;
use crate::{
    AppState, auth,
    clock::Timestamp,
    error::{ApiError, ErrorResponse},
    intelligence::lexicon,
    market::InstrumentId,
    schema::wire_enum,
};

/// The version of the statistics, stored with each market's.
pub const MODEL_VERSION: &str = "stats-1";
/// How long an isolate keeps every market's statistics: they are computed about once a day.
pub const CACHE_TTL: Duration = Duration::from_secs(10 * 60);
/// After this long without being computed again, a market's statistics are stale.
pub const STALE_AFTER: Duration = Duration::from_secs(3 * 24 * 60 * 60);

wire_enum! {
    /// Where a market's 30 day realized volatility sits in its last year.
    VolRegime {
        /// Below its 20th percentile.
        Compressed = "compressed",
        Normal = "normal",
        /// From its 80th.
        Elevated = "elevated",
        /// From its 95th.
        Extreme = "extreme",
    }
}

impl VolRegime {
    pub const fn of(percentile: u8) -> Self {
        if percentile >= 95 {
            Self::Extreme
        } else if percentile >= 80 {
            Self::Elevated
        } else if percentile < 20 {
            Self::Compressed
        } else {
            Self::Normal
        }
    }
}

/// Returns over one kind of period (a calendar month, a weekday), across every one read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct PeriodStat {
    pub mean_pct: f64,
    pub median_pct: f64,
    /// Share of the periods that closed higher, 0 to 100.
    #[schema(minimum = 0, maximum = 100)]
    pub hit_rate: u8,
    pub samples: u32,
    /// Absent without samples (NaN is not JSON).
    #[serde(default)]
    pub best_pct: f64,
    #[serde(default)]
    pub worst_pct: f64,
}

/// One UTC hour of the day, from hourly candles.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct HourStat {
    pub mean_pct: f64,
    #[schema(minimum = 0, maximum = 100)]
    pub hit_rate: u8,
    /// The average size of the hour's move, either way.
    pub mean_abs_pct: f64,
    pub samples: u32,
}

/// The average year's path at the end of one of its weeks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct CurvePoint {
    /// 0 to 52.
    pub week: u8,
    /// Cumulative from the year's start.
    pub mean_pct: f64,
    /// Years that week was read in.
    pub samples: u32,
}

/// How the weeks ahead went in past years.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct SeasonalWindow {
    pub weeks: u8,
    pub mean_pct: f64,
    #[schema(minimum = 0, maximum = 100)]
    pub hit_rate: u8,
    pub years: u32,
}

/// Realized volatility, annualized over 365 days.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Volatility {
    pub d7_pct: f64,
    pub d30_pct: f64,
    pub d90_pct: f64,
    /// Where the 30 day figure sits among the year's, 0 to 100.
    #[schema(minimum = 0, maximum = 100)]
    pub percentile: u8,
    pub regime: VolRegime,
}

/// Correlation of daily returns with Bitcoin's.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Correlation {
    pub d30: f64,
    pub d90: f64,
    /// How much the market moved per unit of Bitcoin's move over 90 days.
    pub beta_90d: f64,
}

/// The last year's high and low, and how far the price is from each.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct PriceRange {
    pub high_52w: f64,
    pub low_52w: f64,
    pub from_high_pct: f64,
    pub from_low_pct: f64,
}

/// One market's statistics, as computed and stored.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct MarketStats {
    pub instrument: InstrumentId,
    pub model: String,
    pub computed_at_ms: Timestamp,
    /// The first daily candle read.
    pub first_day_ms: Timestamp,
    pub last_close: f64,
    /// Calendar years with candles.
    pub years: u32,
    /// January first.
    pub months: Vec<PeriodStat>,
    /// Monday first, UTC days.
    pub weekdays: Vec<PeriodStat>,
    /// 00:00 UTC first.
    pub hours: Vec<HourStat>,
    /// The average year, one point a week, from past years only.
    pub curve: Vec<CurvePoint>,
    /// This year so far, cumulative, one point a week.
    pub this_year: Vec<f64>,
    /// The week of the year it was computed in.
    pub this_week: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub month_to_date_pct: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year_to_date_pct: Option<f64>,
    /// The weeks just ahead, in past years.
    pub ahead: SeasonalWindow,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub volatility: Option<Volatility>,
    /// Absent for Bitcoin.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub correlation: Option<Correlation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<PriceRange>,
}

impl MarketStats {
    /// Whether a stored record has the shape the page expects.
    pub fn is_whole(&self) -> bool {
        self.months.len() == 12
            && self.weekdays.len() == 7
            && self.hours.len() == 24
            && self.curve.len() == compute::WEEKS
            && self.this_year.len() <= compute::WEEKS
            && self.last_close.is_finite()
            && self.last_close > 0.0
    }

    pub fn is_stale(&self, now: Timestamp) -> bool {
        self.computed_at_ms + STALE_AFTER < now
    }
}

/// What the statistics routes read from, and what an isolate keeps of it.
pub struct StatsServices {
    pub store: Arc<dyn StatsStore>,
    cache: Mutex<Option<(Timestamp, Vec<MarketStats>)>>,
}

impl StatsServices {
    pub fn new(store: Arc<dyn StatsStore>) -> Self {
        Self {
            store,
            cache: Mutex::new(None),
        }
    }

    fn cached(&self) -> MutexGuard<'_, Option<(Timestamp, Vec<MarketStats>)>> {
        self.cache.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Every market's statistics, read at most once per `CACHE_TTL`.
    pub async fn all(&self, now: Timestamp) -> Result<Vec<MarketStats>, ApiError> {
        if let Some((at, stats)) = self.cached().as_ref()
            && now < *at + CACHE_TTL
        {
            return Ok(stats.clone());
        }
        let stats = self
            .store
            .all()
            .await
            .map_err(|_| ApiError::ContextUnavailable)?;
        *self.cached() = Some((now, stats.clone()));
        Ok(stats)
    }
}

/// One tracked market's seasonality, volatility, correlation and range.
#[utoipa::path(
    get,
    path = "/v1/intelligence/seasonality/{instrument}",
    tag = "intelligence",
    security(("session" = [])),
    params(("instrument" = InstrumentId, Path, description = "A tracked perpetual")),
    responses(
        (status = 200, description = "The market's statistics", body = MarketStats),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "Not a tracked market, or not computed yet", body = ErrorResponse),
        (status = 503, description = "Statistics are not configured or cannot be read", body = ErrorResponse)
    )
)]
pub async fn seasonality(
    State(state): State<AppState>,
    headers: HeaderMap,
    instrument: Result<Path<String>, PathRejection>,
) -> Result<Json<MarketStats>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let Path(instrument) = instrument.map_err(|_| ApiError::UnknownInstrument)?;
    let instrument = InstrumentId::parse(&instrument)
        .filter(lexicon::is_tracked)
        .ok_or(ApiError::UnknownInstrument)?;
    let services = state.intelligence()?;
    let stats = services.stats()?;
    stats
        .all(services.clock.now())
        .await?
        .into_iter()
        .find(|stats| stats.instrument == instrument)
        .map(Json)
        .ok_or(ApiError::UnknownMarket)
}
