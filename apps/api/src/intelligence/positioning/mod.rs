//! Positioning: who holds what in the futures markets behind Dexera's perpetuals, week by week,
//! and how unusual it is ([ADR 0020]).
//!
//! A source of kind `reports` (`report`) is read by its own ingester (`ingest`) on the market
//! cron's positioning slots: each run asks for the weeks after the latest stored and writes them
//! with the source's state in one batch (`store`). Reads compute everything else from the stored
//! weeks: nets, weekly changes, where the speculators' net sits in its last three years
//! (percentile, z-score, crowding) and how long it has been moving one way. Like news, it is
//! untrusted context and never a trading signal.
//!
//! [ADR 0020]: ../../../../../docs/decisions/0020-market-context-sources.md

pub mod ingest;
pub mod report;
pub mod store;

use std::{
    sync::{Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{PathRejection, QueryRejection},
    },
    http::HeaderMap,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use self::store::PositioningStore;
use crate::{
    AppState, auth,
    clock::{DAY, Timestamp},
    error::{ApiError, ErrorResponse},
    market::InstrumentId,
    schema::wire_enum,
};

/// How often each report family's slot comes round: once an hour (`worker_entry`). A run that
/// finds nothing due makes no request and writes nothing.
pub const CADENCE: Duration = Duration::from_secs(60 * 60);
/// Weeks a percentile looks back over: three years.
pub const HISTORY_WEEKS: usize = 156;
/// Weeks stored, a little more than `HISTORY_WEEKS` so the oldest still has a change.
pub const KEPT_WEEKS: i64 = 160;
/// Rows one family stores in a UTC day, at most: enough for a first fill of the largest family
/// (nine markets over `KEPT_WEEKS`) within a day, while a normal week writes one row per market.
pub const MAX_ROWS_PER_DAY: u32 = 1_500;
/// A report is as of a Tuesday and published on the Friday after at 15:30 New York time: 19:30
/// UTC in summer, 20:30 in winter. A run looks for it from the earlier.
const RELEASE_AFTER: Duration = Duration::from_secs(3 * 24 * 60 * 60 + 19 * 60 * 60 + 30 * 60);
/// How long after its release time a report missing is late: a holiday or a delay at the agency.
pub const LATE_AFTER: Duration = Duration::from_secs(6 * 60 * 60);
/// How often a late report is asked for, instead of every run.
pub const LATE_RETRY: Duration = Duration::from_secs(6 * 60 * 60);
/// After this long without a newer report, what is shown is stale: a holiday moves a release a
/// few days, never a week.
pub const STALE_AFTER: Duration = Duration::from_secs(14 * 24 * 60 * 60);
/// How long an isolate keeps what it read: reports change once a week.
pub const CACHE_TTL: Duration = Duration::from_secs(10 * 60);
/// Percentile from which positioning is crowded, and its mirror below.
pub const CROWDED: u8 = 90;
/// Percentile from which positioning leans, and its mirror below.
pub const LEANING: u8 = 65;

wire_enum! {
    /// The futures markets whose positioning Dexera follows. Each is read from one report
    /// family and may stand for one of Dexera's perpetuals.
    CotMarket {
        Bitcoin = "bitcoin",
        Ether = "ether",
        Solana = "solana",
        Xrp = "xrp",
        Gold = "gold",
        Silver = "silver",
        CrudeOil = "crude_oil",
        Sp500 = "sp500",
        Nasdaq100 = "nasdaq100",
        DollarIndex = "dollar_index",
        Treasury10y = "treasury_10y",
        Vix = "vix",
    }
}

wire_enum! {
    /// A report's breakdown of traders. Financial and commodity markets name theirs differently.
    ReportFamily {
        Financial = "financial",
        Commodities = "commodities",
    }
}

wire_enum! {
    /// A group of traders in a report, in its family's order (`ReportFamily::groups`).
    TraderGroup {
        Dealers = "dealers",
        AssetManagers = "asset_managers",
        LeveragedFunds = "leveraged_funds",
        Producers = "producers",
        SwapDealers = "swap_dealers",
        ManagedMoney = "managed_money",
        OtherReportables = "other_reportables",
        SmallTraders = "small_traders",
    }
}

wire_enum! {
    /// Where the speculators' net sits in its last three years.
    Crowding {
        CrowdedShort = "crowded_short",
        Short = "short",
        Neutral = "neutral",
        Long = "long",
        CrowdedLong = "crowded_long",
    }
}

impl ReportFamily {
    /// Its groups, in the order a row's positions are.
    pub const fn groups(self) -> [TraderGroup; 5] {
        match self {
            Self::Financial => [
                TraderGroup::Dealers,
                TraderGroup::AssetManagers,
                TraderGroup::LeveragedFunds,
                TraderGroup::OtherReportables,
                TraderGroup::SmallTraders,
            ],
            Self::Commodities => [
                TraderGroup::Producers,
                TraderGroup::SwapDealers,
                TraderGroup::ManagedMoney,
                TraderGroup::OtherReportables,
                TraderGroup::SmallTraders,
            ],
        }
    }

    /// The speculators: leveraged funds, or managed money. The group positioning reads by.
    pub const fn speculators(self) -> usize {
        2
    }
}

impl CotMarket {
    pub const fn index(self) -> usize {
        self as usize
    }

    /// The upstream contract's code.
    pub const fn code(self) -> &'static str {
        match self {
            Self::Bitcoin => "133741",
            Self::Ether => "146021",
            Self::Solana => "177741",
            Self::Xrp => "176740",
            Self::Gold => "088691",
            Self::Silver => "084691",
            Self::CrudeOil => "067651",
            Self::Sp500 => "13874+",
            Self::Nasdaq100 => "20974+",
            Self::DollarIndex => "098662",
            Self::Treasury10y => "043602",
            Self::Vix => "1170E1",
        }
    }

    pub fn from_code(code: &str) -> Option<Self> {
        Self::ALL
            .iter()
            .copied()
            .find(|market| market.code() == code)
    }

    pub const fn family(self) -> ReportFamily {
        match self {
            Self::Gold | Self::Silver | Self::CrudeOil => ReportFamily::Commodities,
            _ => ReportFamily::Financial,
        }
    }

    /// The perpetual it stands for, when Dexera lists one.
    pub fn instrument(self) -> Option<InstrumentId> {
        let id = match self {
            Self::Bitcoin => "BTC-PERP",
            Self::Ether => "ETH-PERP",
            Self::Solana => "SOL-PERP",
            Self::Xrp => "XRP-PERP",
            Self::Gold => "PAXG-PERP",
            _ => return None,
        };
        InstrumentId::parse(id)
    }

    /// The market whose positioning stands for `instrument`, if any.
    pub fn for_instrument(instrument: &InstrumentId) -> Option<Self> {
        Self::ALL
            .iter()
            .copied()
            .find(|market| market.instrument().as_ref() == Some(instrument))
    }
}

impl Crowding {
    pub const fn of(percentile: u8) -> Self {
        if percentile >= CROWDED {
            Self::CrowdedLong
        } else if percentile >= LEANING {
            Self::Long
        } else if percentile <= 100 - CROWDED {
            Self::CrowdedShort
        } else if percentile <= 100 - LEANING {
            Self::Short
        } else {
            Self::Neutral
        }
    }
}

/// One market's week, as stored: open interest and each group's long and short contracts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReportRow {
    pub market: CotMarket,
    /// The Tuesday it is as of, at UTC midnight.
    pub report_date: Timestamp,
    pub open_interest: i64,
    /// `[long, short]` per group, in the family's order.
    pub positions: Vec<[i64; 2]>,
}

impl ReportRow {
    pub fn key(&self) -> (CotMarket, Timestamp) {
        (self.market, self.report_date)
    }

    fn net(&self, group: usize) -> i64 {
        self.positions
            .get(group)
            .map_or(0, |[long, short]| long - short)
    }
}

/// One group in one week.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct GroupPosition {
    pub group: TraderGroup,
    pub long: i64,
    pub short: i64,
    /// Long minus short.
    pub net: i64,
    /// Net minus the week before's; absent for the oldest week.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub change: Option<i64>,
}

/// A week of one market.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct PositioningWeek {
    pub report_date_ms: Timestamp,
    pub open_interest: i64,
    /// In the family's order.
    pub groups: Vec<GroupPosition>,
}

/// Where the speculators stand now, against their last three years.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct PositioningSummary {
    pub market: CotMarket,
    pub family: ReportFamily,
    /// The perpetual it stands for, when Dexera lists one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instrument: Option<InstrumentId>,
    /// The group read: leveraged funds or managed money.
    pub speculators: TraderGroup,
    pub report_date_ms: Timestamp,
    /// When the report came out, about: the Friday after, at 20:30 UTC.
    pub released_at_ms: Timestamp,
    /// No report for `STALE_AFTER`: the latest may have been missed.
    pub stale: bool,
    pub open_interest: i64,
    pub open_interest_change: Option<i64>,
    pub net: i64,
    pub net_change: Option<i64>,
    /// Net as a share of open interest, -100 to 100.
    pub net_share: f64,
    /// Share of the weeks looked back over whose net was at or below this one's, 0 to 100.
    #[schema(minimum = 0, maximum = 100)]
    pub percentile: u8,
    /// Standard deviations from the mean net over the weeks looked back over.
    pub z_score: f64,
    pub crowding: Crowding,
    /// Weeks in a row the net has risen (positive) or fallen (negative), up to now.
    pub streak: i32,
    /// Weeks looked back over: up to 156.
    pub weeks: u32,
    /// The speculators' net over the last 52 weeks, oldest first.
    pub recent: Vec<i64>,
}

/// Every followed market's latest week.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PositioningOverview {
    /// In `CotMarket` order; markets without a stored report are left out.
    pub markets: Vec<PositioningSummary>,
    pub read_at_ms: Timestamp,
}

/// One market's stored weeks with its summary.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PositioningHistory {
    pub summary: PositioningSummary,
    pub groups: Vec<TraderGroup>,
    /// Oldest first.
    pub weeks: Vec<PositioningWeek>,
}

/// About when the report of `report_date` came out.
fn released_at(report_date: Timestamp) -> Timestamp {
    report_date + Duration::from_secs(3 * 24 * 60 * 60 + 20 * 60 * 60 + 30 * 60)
}

/// The latest report date that should be out at `now`: the last Tuesday whose Friday release
/// time has passed.
pub fn expected_report(now: Timestamp) -> Timestamp {
    let mut day = (now - RELEASE_AFTER).day();
    // 1970-01-01 was a Thursday: day 5 is a Tuesday.
    day -= (day - 5).rem_euclid(7);
    Timestamp::from_unix_ms(day * DAY.as_millis() as i64)
}

/// When a run first looks for the report of `report_date`.
pub(crate) fn due_at(report_date: Timestamp) -> Timestamp {
    report_date + RELEASE_AFTER
}

/// The summary of a market's weeks, oldest first; None without any.
pub fn summarize(rows: &[ReportRow], now: Timestamp) -> Option<PositioningSummary> {
    let latest = rows.last()?;
    let previous = rows.len().checked_sub(2).and_then(|index| rows.get(index));
    let family = latest.market.family();
    let group = family.speculators();
    let window = &rows[rows.len().saturating_sub(HISTORY_WEEKS)..];
    let nets: Vec<i64> = window.iter().map(|row| row.net(group)).collect();
    let net = latest.net(group);
    let at_or_below = nets.iter().filter(|value| **value <= net).count();
    let percentile = u8::try_from(at_or_below * 100 / nets.len()).unwrap_or(100);
    let mean = nets.iter().sum::<i64>() as f64 / nets.len() as f64;
    let variance = nets
        .iter()
        .map(|value| (*value as f64 - mean).powi(2))
        .sum::<f64>()
        / nets.len() as f64;
    let z_score = if variance > 0.0 {
        (net as f64 - mean) / variance.sqrt()
    } else {
        0.0
    };
    let mut streak = 0i32;
    for pair in nets.windows(2).rev() {
        let step = (pair[1] - pair[0]).signum() as i32;
        if step == 0 || (streak != 0 && step != streak.signum()) {
            break;
        }
        streak += step;
    }
    let recent = nets[nets.len().saturating_sub(52)..].to_vec();
    Some(PositioningSummary {
        market: latest.market,
        family,
        instrument: latest.market.instrument(),
        speculators: family.groups()[group],
        report_date_ms: latest.report_date,
        released_at_ms: released_at(latest.report_date),
        stale: latest.report_date + STALE_AFTER < now,
        open_interest: latest.open_interest,
        open_interest_change: previous.map(|row| latest.open_interest - row.open_interest),
        net,
        net_change: previous.map(|row| net - row.net(group)),
        net_share: round(if latest.open_interest > 0 {
            net as f64 * 100.0 / latest.open_interest as f64
        } else {
            0.0
        }),
        percentile,
        z_score: round(z_score),
        crowding: Crowding::of(percentile),
        streak,
        weeks: u32::try_from(nets.len()).unwrap_or(u32::MAX),
        recent,
    })
}

/// Two decimals, which is all the page shows.
pub(crate) fn round(value: f64) -> f64 {
    if value.is_finite() {
        (value * 100.0).round() / 100.0
    } else {
        0.0
    }
}

/// A market's weeks as served, oldest first.
pub fn weeks(rows: &[ReportRow]) -> Vec<PositioningWeek> {
    let mut previous: Option<&ReportRow> = None;
    rows.iter()
        .map(|row| {
            let groups = row
                .market
                .family()
                .groups()
                .iter()
                .enumerate()
                .map(|(index, group)| {
                    let [long, short] = row.positions.get(index).copied().unwrap_or([0, 0]);
                    GroupPosition {
                        group: *group,
                        long,
                        short,
                        net: long - short,
                        change: previous.map(|before| row.net(index) - before.net(index)),
                    }
                })
                .collect();
            previous = Some(row);
            PositioningWeek {
                report_date_ms: row.report_date,
                open_interest: row.open_interest,
                groups,
            }
        })
        .collect()
}

/// What the positioning routes read from, and what an isolate keeps of it.
pub struct PositioningServices {
    pub store: std::sync::Arc<dyn PositioningStore>,
    cache: Mutex<Option<(Timestamp, Vec<ReportRow>)>>,
}

impl PositioningServices {
    pub fn new(store: std::sync::Arc<dyn PositioningStore>) -> Self {
        Self {
            store,
            cache: Mutex::new(None),
        }
    }

    fn cached(&self) -> MutexGuard<'_, Option<(Timestamp, Vec<ReportRow>)>> {
        self.cache.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Every stored week of the last `KEPT_WEEKS`, by market then date, read at most once per
    /// `CACHE_TTL`.
    pub async fn rows(&self, now: Timestamp) -> Result<Vec<ReportRow>, ApiError> {
        if let Some((at, rows)) = self.cached().as_ref()
            && now < *at + CACHE_TTL
        {
            return Ok(rows.clone());
        }
        let since = now - Duration::from_secs(KEPT_WEEKS as u64 * 7 * 24 * 60 * 60);
        let rows = self
            .store
            .weeks(since)
            .await
            .map_err(|_| ApiError::ContextUnavailable)?;
        *self.cached() = Some((now, rows.clone()));
        Ok(rows)
    }

    /// A market's weeks released by `as_of`, oldest first.
    pub async fn market_rows(
        &self,
        market: CotMarket,
        now: Timestamp,
        as_of: Timestamp,
    ) -> Result<Vec<ReportRow>, ApiError> {
        Ok(self
            .rows(now)
            .await?
            .into_iter()
            .filter(|row| row.market == market && released_at(row.report_date) <= as_of)
            .collect())
    }

    /// The summary of every market with a week released by `as_of`, as it stood then.
    pub async fn overview(
        &self,
        now: Timestamp,
        as_of: Timestamp,
    ) -> Result<PositioningOverview, ApiError> {
        let rows = self.rows(now).await?;
        let markets = CotMarket::ALL
            .iter()
            .filter_map(|market| {
                let own: Vec<ReportRow> = rows
                    .iter()
                    .filter(|row| row.market == *market && released_at(row.report_date) <= as_of)
                    .cloned()
                    .collect();
                summarize(&own, as_of)
            })
            .collect();
        Ok(PositioningOverview {
            markets,
            read_at_ms: now,
        })
    }
}

/// When positioning is read as of: a moment in the past, or now when absent.
#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct PositioningQuery {
    /// Read the weeks released by then, as they stood; later than now reads now.
    as_of_ms: Option<Timestamp>,
}

impl PositioningQuery {
    fn as_of(
        query: Result<Query<Self>, QueryRejection>,
        now: Timestamp,
    ) -> Result<Timestamp, ApiError> {
        let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
        match query.as_of_ms {
            Some(at) if at.unix_ms() < 0 => Err(ApiError::InvalidRequest),
            Some(at) => Ok(at.min(now)),
            None => Ok(now),
        }
    }
}

/// The latest week of every followed market, with how unusual the speculators' net is.
#[utoipa::path(
    get,
    path = "/v1/intelligence/positioning",
    tag = "intelligence",
    security(("session" = [])),
    params(PositioningQuery),
    responses(
        (status = 200, description = "Every followed market's latest week", body = PositioningOverview),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Positioning is not configured or cannot be read", body = ErrorResponse)
    )
)]
pub async fn positioning(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<PositioningQuery>, QueryRejection>,
) -> Result<Json<PositioningOverview>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let services = state.intelligence()?;
    let now = services.clock.now();
    let as_of = PositioningQuery::as_of(query, now)?;
    let positioning = services.positioning()?;
    Ok(Json(positioning.overview(now, as_of).await?))
}

/// One market's stored weeks, every group, oldest first.
#[utoipa::path(
    get,
    path = "/v1/intelligence/positioning/{market}",
    tag = "intelligence",
    security(("session" = [])),
    params(("market" = CotMarket, Path, description = "The futures market"), PositioningQuery),
    responses(
        (status = 200, description = "The market's weeks", body = PositioningHistory),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such market, or nothing stored for it", body = ErrorResponse),
        (status = 503, description = "Positioning is not configured or cannot be read", body = ErrorResponse)
    )
)]
pub async fn positioning_history(
    State(state): State<AppState>,
    headers: HeaderMap,
    market: Result<Path<String>, PathRejection>,
    query: Result<Query<PositioningQuery>, QueryRejection>,
) -> Result<Json<PositioningHistory>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let Path(market) = market.map_err(|_| ApiError::UnknownMarket)?;
    let market = CotMarket::parse(&market).ok_or(ApiError::UnknownMarket)?;
    let services = state.intelligence()?;
    let now = services.clock.now();
    let as_of = PositioningQuery::as_of(query, now)?;
    let positioning = services.positioning()?;
    let rows = positioning.market_rows(market, now, as_of).await?;
    let summary = summarize(&rows, as_of).ok_or(ApiError::UnknownMarket)?;
    Ok(Json(PositioningHistory {
        summary,
        groups: market.family().groups().to_vec(),
        weeks: weeks(&rows),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(week: i64, net: i64) -> ReportRow {
        ReportRow {
            market: CotMarket::Bitcoin,
            report_date: Timestamp::from_unix_ms((5 + week * 7) * DAY.as_millis() as i64),
            open_interest: 1_000,
            positions: vec![[0, 0], [0, 0], [500 + net, 500], [0, 0], [0, 0]],
        }
    }

    #[test]
    fn the_latest_report_is_the_last_tuesday_released() {
        // 2026-12-04 was a Friday; its report is as of Tuesday 2026-12-01.
        let friday = Timestamp::from_unix_ms(1_796_342_400_000); // 2026-12-04T00:00Z
        let tuesday = Timestamp::from_unix_ms(1_796_083_200_000); // 2026-12-01T00:00Z
        let before = friday + Duration::from_secs(19 * 3600);
        let after = friday + Duration::from_secs(20 * 3600);
        assert_eq!(expected_report(after), tuesday);
        assert_eq!(
            expected_report(before),
            tuesday - Duration::from_secs(7 * 86_400)
        );
        assert_eq!(
            expected_report(after + Duration::from_secs(6 * 86_400)),
            tuesday
        );
    }

    #[test]
    fn a_summary_places_the_net_in_its_history() {
        let rows: Vec<_> = (0..200).map(|week| row(week, week % 50)).collect();
        let now = rows.last().unwrap().report_date + Duration::from_secs(4 * 86_400);
        let summary = summarize(&rows, now).unwrap();
        assert_eq!(summary.weeks, HISTORY_WEEKS as u32);
        assert_eq!(summary.net, 49);
        assert_eq!(summary.percentile, 100);
        assert_eq!(summary.crowding, Crowding::CrowdedLong);
        assert_eq!(summary.net_change, Some(1));
        assert_eq!(summary.streak, 49);
        assert_eq!(summary.recent.len(), 52);
        assert!(!summary.stale);
        assert!(summarize(&rows, now + STALE_AFTER).unwrap().stale);

        let falling: Vec<_> = (0..10).map(|week| row(week, 100 - week * 10)).collect();
        let summary = summarize(&falling, now).unwrap();
        assert_eq!(summary.streak, -9);
        assert_eq!(summary.percentile, 10);
        assert_eq!(summary.crowding, Crowding::CrowdedShort);
        assert!(summarize(&[], now).is_none());
    }

    #[test]
    fn a_first_fill_fits_in_a_day() {
        for family in [ReportFamily::Financial, ReportFamily::Commodities] {
            let markets = CotMarket::ALL
                .iter()
                .filter(|market| market.family() == family)
                .count();
            assert!(markets * KEPT_WEEKS as usize <= MAX_ROWS_PER_DAY as usize);
        }
    }

    #[test]
    fn every_market_reads_from_its_own_family() {
        for market in CotMarket::ALL {
            assert_eq!(CotMarket::from_code(market.code()), Some(*market));
            if let Some(instrument) = market.instrument() {
                assert_eq!(CotMarket::for_instrument(&instrument), Some(*market));
            }
        }
        assert_eq!(
            ReportFamily::Commodities.groups()[ReportFamily::Commodities.speculators()],
            TraderGroup::ManagedMoney
        );
    }
}
