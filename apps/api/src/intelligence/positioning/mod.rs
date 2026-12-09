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

use std::{sync::Arc, time::Duration};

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
use super::{
    CONTEXT_TTL,
    cache::Kept,
    numbers::{Spread, count, mean, percentile_rank, round2, std_dev},
};
use crate::{
    AppState, auth,
    clock::{self, CivilDate, Timestamp, Weekday, Zone, days, hours},
    error::{ApiError, ErrorResponse},
    market::InstrumentId,
    schema::wire_enum,
};

/// Weeks a percentile looks back over: three years.
pub const HISTORY_WEEKS: usize = 156;
/// Weeks stored, a little more than `HISTORY_WEEKS` so the oldest still has a change.
pub const KEPT_WEEKS: u64 = 160;
/// How far back weeks are stored, and a first run reads.
pub const KEPT: Duration = clock::weeks(KEPT_WEEKS);
/// Weeks of the speculators' net a summary carries for its sparkline.
pub const RECENT_WEEKS: usize = 52;
/// Rows one family stores in a UTC day, at most: enough for a first fill of the largest family
/// (nine markets over `KEPT_WEEKS`) within a day, while a normal week writes one row per market.
pub const MAX_ROWS_PER_DAY: u32 = 1_500;
/// How long after its release time a report missing is late: a delay at the agency.
pub const LATE_AFTER: Duration = hours(6);
/// How often a late report is asked for, instead of every run.
pub const LATE_RETRY: Duration = hours(6);
/// After this long without a newer report, what is shown is stale: a holiday moves a release a
/// few days, never a week.
pub const STALE_AFTER: Duration = days(14);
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

/// Trader groups in every report family.
pub const GROUPS: usize = 5;
/// Where the speculators are in every family's groups.
const SPECULATORS: usize = 2;

impl ReportFamily {
    /// Its groups, in the order a row's positions are.
    pub const fn groups(self) -> [TraderGroup; GROUPS] {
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
    pub const fn speculators(self) -> TraderGroup {
        self.groups()[SPECULATORS]
    }
}

impl CotMarket {
    pub const fn index(self) -> usize {
        self as usize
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

/// One group's contracts in one week. Stored as `[long, short]`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "[i64; 2]", into = "[i64; 2]")]
pub struct Position {
    pub long: i64,
    pub short: i64,
}

impl Position {
    pub const fn net(self) -> i64 {
        self.long - self.short
    }
}

impl From<[i64; 2]> for Position {
    fn from([long, short]: [i64; 2]) -> Self {
        Self { long, short }
    }
}

impl From<Position> for [i64; 2] {
    fn from(position: Position) -> Self {
        [position.long, position.short]
    }
}

/// One market's week, as stored: open interest and each group's long and short contracts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReportRow {
    pub market: CotMarket,
    /// The day it is as of: a Tuesday, unless a holiday moved it.
    pub report_date: CivilDate,
    pub open_interest: i64,
    /// In the family's order.
    pub positions: [Position; GROUPS],
}

impl ReportRow {
    pub fn key(&self) -> (CotMarket, CivilDate) {
        (self.market, self.report_date)
    }

    fn speculators(&self) -> i64 {
        self.positions[SPECULATORS].net()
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
    /// When the report came out (`release_of`).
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

/// When a report comes out.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Release {
    pub at: Timestamp,
    /// Moved from its Friday to the Monday after by a holiday.
    pub delayed: bool,
}

/// When the report of `report_date` comes out: the Friday after at 15:30 New York time, or the
/// Monday after when that Friday is a federal holiday, as the agency publishes.
pub const fn release_of(report_date: CivilDate) -> Release {
    let friday = report_date.next(Weekday::Friday);
    let delayed = fixed_holiday(friday);
    let day = if delayed { friday.add_days(3) } else { friday };
    Release {
        at: Zone::NewYork.at(day, 15, 30),
        delayed,
    }
}

/// Whether a weekday is a US federal holiday on a fixed date, as observed: one on a Saturday is
/// observed the Friday before, one on a Sunday the Monday after. A Friday release only ever falls
/// on these (the floating holidays are Mondays and Thursdays).
pub const fn fixed_holiday(date: CivilDate) -> bool {
    const fn fixed(date: CivilDate) -> bool {
        matches!(
            (date.month, date.day),
            (1, 1) | (6, 19) | (7, 4) | (11, 11) | (12, 25)
        )
    }
    match date.weekday() {
        Weekday::Friday => fixed(date) || fixed(date.add_days(1)),
        Weekday::Monday => fixed(date) || fixed(date.add_days(-1)),
        Weekday::Saturday | Weekday::Sunday => false,
        _ => fixed(date),
    }
}

/// The latest report that should be out at `now`: the last Tuesday whose release has passed.
pub const fn expected_report(now: Timestamp) -> CivilDate {
    let tuesday = now.date().last(Weekday::Tuesday);
    if release_of(tuesday).at.unix_ms() <= now.unix_ms() {
        tuesday
    } else {
        tuesday.add_days(-7)
    }
}

/// The summary of a market's weeks, oldest first; None without any.
pub fn summarize(rows: &[ReportRow], now: Timestamp) -> Option<PositioningSummary> {
    let latest = rows.last()?;
    let previous = rows.len().checked_sub(2).and_then(|index| rows.get(index));
    let family = latest.market.family();
    let window = &rows[rows.len().saturating_sub(HISTORY_WEEKS)..];
    let nets: Vec<i64> = window.iter().map(ReportRow::speculators).collect();
    let net = latest.speculators();
    let percentile = percentile_rank(&nets, &net);
    let values: Vec<f64> = nets.iter().map(|net| *net as f64).collect();
    let deviation = std_dev(&values, Spread::Population);
    let z_score = if deviation > 0.0 {
        (net as f64 - mean(&values)) / deviation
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
    let recent = nets[nets.len().saturating_sub(RECENT_WEEKS)..].to_vec();
    let report_date = latest.report_date.midnight();
    Some(PositioningSummary {
        market: latest.market,
        family,
        instrument: latest.market.instrument(),
        speculators: family.speculators(),
        report_date_ms: report_date,
        released_at_ms: release_of(latest.report_date).at,
        stale: report_date + STALE_AFTER < now,
        open_interest: latest.open_interest,
        open_interest_change: previous.map(|row| latest.open_interest - row.open_interest),
        net,
        net_change: previous.map(|row| net - row.speculators()),
        net_share: round2(if latest.open_interest > 0 {
            net as f64 * 100.0 / latest.open_interest as f64
        } else {
            0.0
        }),
        percentile,
        z_score: round2(z_score),
        crowding: Crowding::of(percentile),
        streak,
        weeks: count(nets.len()),
        recent,
    })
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
                .zip(row.positions)
                .enumerate()
                .map(|(index, (group, position))| GroupPosition {
                    group: *group,
                    long: position.long,
                    short: position.short,
                    net: position.net(),
                    change: previous.map(|before| position.net() - before.positions[index].net()),
                })
                .collect();
            previous = Some(row);
            PositioningWeek {
                report_date_ms: row.report_date.midnight(),
                open_interest: row.open_interest,
                groups,
            }
        })
        .collect()
}

/// What the positioning routes read from, and what an isolate keeps of it.
pub struct PositioningServices {
    pub store: Arc<dyn PositioningStore>,
    rows: Kept<Arc<[ReportRow]>>,
}

impl PositioningServices {
    pub fn new(store: Arc<dyn PositioningStore>) -> Self {
        Self {
            store,
            rows: Kept::default(),
        }
    }

    /// Every stored week of the last `KEPT_WEEKS`, by market then date, read at most once per
    /// `CONTEXT_TTL`.
    async fn rows(&self, now: Timestamp) -> Result<Arc<[ReportRow]>, ApiError> {
        self.rows
            .get_or_load(now, CONTEXT_TTL, async {
                self.store
                    .weeks((now - KEPT).date())
                    .await
                    .map(Arc::from)
                    .map_err(|_| ApiError::ContextUnavailable)
            })
            .await
    }

    /// A market's weeks released by `as_of`, oldest first.
    pub async fn market_rows(
        &self,
        market: CotMarket,
        now: Timestamp,
        as_of: Timestamp,
    ) -> Result<Vec<ReportRow>, ApiError> {
        Ok(released(&self.rows(now).await?, market, as_of))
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
            .filter_map(|market| summarize(&released(&rows, *market, as_of), as_of))
            .collect();
        Ok(PositioningOverview {
            markets,
            read_at_ms: now,
        })
    }
}

/// A market's weeks released by `as_of`, oldest first.
fn released(rows: &[ReportRow], market: CotMarket, as_of: Timestamp) -> Vec<ReportRow> {
    rows.iter()
        .filter(|row| row.market == market && release_of(row.report_date).at <= as_of)
        .cloned()
        .collect()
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
        let mut positions = [Position::default(); GROUPS];
        positions[SPECULATORS] = Position {
            long: 500 + net,
            short: 500,
        };
        ReportRow {
            market: CotMarket::Bitcoin,
            // 1970-01-06 was a Tuesday.
            report_date: CivilDate::from_days(5 + week * 7),
            open_interest: 1_000,
            positions,
        }
    }

    #[test]
    fn the_latest_report_is_the_last_tuesday_released() {
        // 2026-12-04 was a Friday, its report as of Tuesday 2026-12-01, out at 20:30 UTC.
        let friday = CivilDate::new(2026, 12, 4).midnight();
        let tuesday = CivilDate::new(2026, 12, 1);
        assert_eq!(
            release_of(tuesday).at,
            friday + hours(20) + Duration::from_secs(30 * 60)
        );
        assert_eq!(expected_report(friday + hours(20)), tuesday.add_days(-7));
        assert_eq!(expected_report(friday + hours(21)), tuesday);
        assert_eq!(expected_report(friday + days(6)), tuesday);
        // In summer New York is UTC-4: out at 19:30 UTC.
        let june = CivilDate::new(2027, 6, 1);
        assert_eq!(
            release_of(june).at,
            CivilDate::new(2027, 6, 4).midnight() + hours(19) + Duration::from_secs(30 * 60)
        );
    }

    #[test]
    fn a_holiday_moves_the_release_to_monday() {
        // New Year's Day 2027 is a Friday: the report of 29 December is out on Monday the 4th.
        let release = release_of(CivilDate::new(2026, 12, 29));
        assert!(release.delayed);
        assert_eq!(release.at.date(), CivilDate::new(2027, 1, 4));
        let before = CivilDate::new(2027, 1, 4).midnight() + hours(12);
        assert_eq!(expected_report(before), CivilDate::new(2026, 12, 22));
        // Christmas 2027 is a Saturday, observed on Friday the 24th; 1 January 2028 too, on the
        // 31st. Independence Day 2027 is a Sunday, observed on Monday the 5th.
        assert!(fixed_holiday(CivilDate::new(2027, 12, 24)));
        assert!(fixed_holiday(CivilDate::new(2027, 12, 31)));
        assert!(fixed_holiday(CivilDate::new(2027, 7, 5)));
        assert!(!fixed_holiday(CivilDate::new(2027, 1, 8)));
    }

    #[test]
    fn a_summary_places_the_net_in_its_history() {
        let rows: Vec<_> = (0..200).map(|week| row(week, week % 50)).collect();
        let now = rows.last().unwrap().report_date.midnight() + days(4);
        let summary = summarize(&rows, now).unwrap();
        assert_eq!(summary.weeks, HISTORY_WEEKS as u32);
        assert_eq!(summary.net, 49);
        assert_eq!(summary.percentile, 100);
        assert_eq!(summary.crowding, Crowding::CrowdedLong);
        assert_eq!(summary.net_change, Some(1));
        assert_eq!(summary.streak, 49);
        assert_eq!(summary.recent.len(), RECENT_WEEKS);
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
            assert!(markets as u64 * KEPT_WEEKS <= u64::from(MAX_ROWS_PER_DAY));
        }
    }

    #[test]
    fn every_market_reads_from_its_own_family() {
        for market in CotMarket::ALL {
            if let Some(instrument) = market.instrument() {
                assert_eq!(CotMarket::for_instrument(&instrument), Some(*market));
            }
        }
        assert_eq!(
            ReportFamily::Commodities.speculators(),
            TraderGroup::ManagedMoney
        );
        assert_eq!(
            ReportFamily::Financial.speculators(),
            TraderGroup::LeveragedFunds
        );
    }
}
