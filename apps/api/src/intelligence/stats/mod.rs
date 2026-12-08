//! Market statistics Dexera computes from its own candles: seasonality (returns by calendar
//! month, weekday and UTC hour, the average path of a year and where this year is on it),
//! realized volatility against its own year and the year's range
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

use std::{sync::Arc, time::Duration};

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
    clock::{Timestamp, days},
    error::{ApiError, ErrorResponse},
    intelligence::{CONTEXT_TTL, cache::Kept, lexicon},
    market::InstrumentId,
    schema::wire_enum,
};

/// The version of the statistics, stored with each market's.
pub const MODEL_VERSION: &str = "stats-1";
/// After this long without being computed again, a market's statistics are stale.
pub const STALE_AFTER: Duration = days(3);
/// Months of a year, weekdays of a week and hours of a day: the periods returns are read by.
pub const MONTHS: usize = 12;
pub const WEEKDAYS: usize = 7;
pub const HOURS: usize = 24;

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

/// Percentile of the year's volatility from which it is extreme.
pub const EXTREME: u8 = 95;
/// From which it is elevated.
pub const ELEVATED: u8 = 80;
/// Below which it is compressed.
pub const COMPRESSED: u8 = 20;

impl VolRegime {
    pub const fn of(percentile: u8) -> Self {
        if percentile >= EXTREME {
            Self::Extreme
        } else if percentile >= ELEVATED {
            Self::Elevated
        } else if percentile < COMPRESSED {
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
    /// The periods that closed higher, exactly.
    pub ups: u32,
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
    /// The hours that closed higher, exactly.
    pub ups: u32,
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
    /// The years the window closed higher, exactly.
    pub ups: u32,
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
    pub months: [PeriodStat; MONTHS],
    /// Monday first, UTC days.
    pub weekdays: [PeriodStat; WEEKDAYS],
    /// 00:00 UTC first.
    pub hours: [HourStat; HOURS],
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<PriceRange>,
}

impl MarketStats {
    /// Whether a stored record has the shape the page expects; the periods' lengths are their
    /// types'.
    pub fn is_whole(&self) -> bool {
        self.curve.len() == compute::WEEKS
            && self.this_year.len() <= compute::WEEKS
            && self.last_close.is_finite()
            && self.last_close > 0.0
    }

    pub fn is_stale(&self, now: Timestamp) -> bool {
        self.computed_at_ms + STALE_AFTER < now
    }
}

/// One market's statistics as the page reads them.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct MarketSeasonality {
    pub stats: MarketStats,
    /// Not computed for `STALE_AFTER`: the page marks it late.
    pub stale: bool,
}

/// What the statistics routes read from, and what an isolate keeps of it.
pub struct StatsServices {
    pub store: Arc<dyn StatsStore>,
    all: Kept<Arc<[MarketStats]>>,
}

impl StatsServices {
    pub fn new(store: Arc<dyn StatsStore>) -> Self {
        Self {
            store,
            all: Kept::default(),
        }
    }

    /// Every market's statistics, read at most once per `CONTEXT_TTL`.
    pub async fn all(&self, now: Timestamp) -> Result<Arc<[MarketStats]>, ApiError> {
        self.all
            .get_or_load(now, CONTEXT_TTL, async {
                self.store
                    .all()
                    .await
                    .map(Arc::from)
                    .map_err(|_| ApiError::ContextUnavailable)
            })
            .await
    }
}

/// One tracked market's seasonality, volatility and range.
#[utoipa::path(
    get,
    path = "/v1/intelligence/seasonality/{instrument}",
    tag = "intelligence",
    security(("session" = [])),
    params(("instrument" = InstrumentId, Path, description = "A tracked perpetual")),
    responses(
        (status = 200, description = "The market's statistics", body = MarketSeasonality),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "Not a tracked market, or not computed yet", body = ErrorResponse),
        (status = 503, description = "Statistics are not configured or cannot be read", body = ErrorResponse)
    )
)]
pub async fn seasonality(
    State(state): State<AppState>,
    headers: HeaderMap,
    instrument: Result<Path<String>, PathRejection>,
) -> Result<Json<MarketSeasonality>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let Path(instrument) = instrument.map_err(|_| ApiError::UnknownInstrument)?;
    let instrument = InstrumentId::parse(&instrument)
        .filter(lexicon::is_tracked)
        .ok_or(ApiError::UnknownInstrument)?;
    let services = state.intelligence()?;
    let now = services.clock.now();
    let stats = services
        .stats()?
        .all(now)
        .await?
        .iter()
        .find(|stats| stats.instrument == instrument)
        .cloned()
        .ok_or(ApiError::UnknownMarket)?;
    Ok(Json(MarketSeasonality {
        stale: stats.is_stale(now),
        stats,
    }))
}
