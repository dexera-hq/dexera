//! The calendar: scheduled events that move the markets Dexera follows, kept in code from the
//! schedules their publishers announce a year ahead, and the expiries and releases Dexera
//! computes from their rules ([ADR 0020]). A source of kind `schedule`: no request, no storage,
//! derived on read. Every date is a public fact. The page never names a publisher.
//!
//! Published schedules (read 2026-12-08):
//! - US rate decisions: the second day of each meeting, 14:00 New York time
//!   (<https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm>, public domain). The page
//!   calls each date tentative until the meeting before it has taken place. No December 2027
//!   meeting is listed yet.
//! - US consumer prices and jobs: 08:30 New York time
//!   (<https://www.bls.gov/schedule/news_release/cpi.htm>,
//!   <https://www.bls.gov/schedule/news_release/empsit.htm>, public domain).
//! - Weekly positioning: the release rule (`positioning::release_of`) matches every date the
//!   agency published, through `POSITIONING_PUBLISHED_UNTIL`
//!   (<https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm>); later
//!   releases are tentative until the 2027 schedule is out.
//!
//! - European and Japanese rate decisions: read from each bank's site (`meetings`), 14:15
//!   Frankfurt time for the ECB, about noon in Tokyo for the BoJ, which sets no time.
//!
//! Computed: monthly crypto options expiry (the month's last Friday, 08:00 UTC, quarterly in
//! March, June, September and December) and monthly bitcoin futures expiry (the month's last
//! Friday, 16:00 London time).
//!
//! [ADR 0020]: ../../../../docs/decisions/0020-market-context-sources.md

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

use super::{
    SourceId,
    economic::{
        CountryCurrency, EconomicEventHistory, EconomicRelease, EconomicSector,
        StoredEconomicEvent, feed::valid_event_id, store::EconomicFilter,
    },
    lexicon::{MacroRole, TRACKED},
    meetings::{CentralBank, Meeting},
    positioning::{CotMarket, release_of},
    source::{Licence, SourceDescriptor},
};
use crate::{
    AppState, auth,
    clock::{CivilDate, Span, Timestamp, Weekday, Zone, days},
    error::{ApiError, ErrorResponse},
    market::InstrumentId,
    schema::wire_enum,
};

/// The longest span one read covers: a quarter.
pub const MAX_SPAN: Duration = days(92);
/// Maximum economic occurrences returned in one calendar read.
pub const MAX_EVENTS: usize = 1_500;
/// Maximum countries accepted in one query filter.
const MAX_COUNTRY_FILTERS: usize = 60;
/// The published schedules run to here: the Fed lists no meeting after November 2027 yet, so the
/// other lists stop here too. Later events are computed only.
pub const PUBLISHED_UNTIL: CivilDate = CivilDate::new(2027, 12, 1);
/// The last positioning release the agency has published; later ones are computed.
pub const POSITIONING_PUBLISHED_UNTIL: CivilDate = CivilDate::new(2026, 12, 28);

pub const CALENDAR: SourceDescriptor = SourceDescriptor {
    id: SourceId::Calendar,
    name: "Published schedules",
    home_url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
    licence: Licence {
        terms_url: "https://www.usa.gov/government-copyright",
        note: "Dates published in advance by US government agencies, in the public domain, and expiries computed from exchange rules. Facts only; nothing is copied.",
    },
};

wire_enum! {
    /// What a scheduled event is.
    EventKind {
        /// A central bank's rate decision; `bank` says whose.
        RateDecision = "rate_decision",
        /// US consumer prices.
        Inflation = "inflation",
        /// The US jobs report.
        Jobs = "jobs",
        /// The weekly futures positioning update (the Positioning tab's data).
        PositioningRelease = "positioning_release",
        /// Crypto options expiring, the month's largest.
        OptionsExpiry = "options_expiry",
        /// Regulated bitcoin and ether futures expiring.
        FuturesExpiry = "futures_expiry",
        /// A global macroeconomic indicator, release, speech or holiday.
        EconomicRelease = "economic_release",
    }
}

wire_enum! {
    /// How much an event usually moves markets, least first.
    EventImportance {
        Low = "low",
        Medium = "medium",
        High = "high",
    }
}

impl EventImportance {
    /// Its rank, least first: what a floor compares.
    const fn rank(self) -> usize {
        self as usize
    }
}

wire_enum! {
    /// More about an event, for its label.
    EventNote {
        /// The rate decision comes with economic projections.
        Projections = "projections",
        /// A quarter's expiry, larger than a month's.
        Quarterly = "quarterly",
        /// Moved from its usual day by a holiday.
        Delayed = "delayed",
    }
}

/// One scheduled event.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct CalendarEvent {
    /// Its kind and time, unique in the calendar.
    pub id: String,
    pub kind: EventKind,
    pub importance: EventImportance,
    pub at_ms: Timestamp,
    /// The markets it usually moves most.
    pub markets: Vec<InstrumentId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<EventNote>,
    /// Not confirmed yet: computed from the usual rule, or marked tentative by its publisher.
    pub tentative: bool,
    /// Whose rate decision; only on rate decisions.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bank: Option<CentralBank>,
    /// The publisher sets no time: `at_ms` is when it usually comes.
    pub approximate_time: bool,
    /// Economic release figures and metadata; only on `economic_release` events.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub economic: Option<EconomicRelease>,
}

/// The events of a span, in time order.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CalendarPage {
    pub start_ms: Timestamp,
    pub end_ms: Timestamp,
    pub events: Vec<CalendarEvent>,
    /// Published schedules are known to here; after it only computed events are listed.
    pub published_until_ms: Timestamp,
    /// Some upstream sources (bank meetings or economic calendar) could not be read.
    pub partial: bool,
    /// True when the span held more economic events than `MAX_EVENTS` and was cut.
    pub truncated: bool,
    /// Distinct countries and currencies available in the economic calendar.
    pub countries: Vec<CountryCurrency>,
}

const fn date(year: i64, month: i64, day: i64) -> CivilDate {
    CivilDate::new(year, month, day)
}

/// Each US rate decision, and whether projections come with it.
const RATE_DECISIONS: &[(CivilDate, bool)] = &[
    (date(2026, 12, 9), true),
    (date(2027, 1, 27), false),
    (date(2027, 3, 17), false),
    (date(2027, 4, 28), false),
    (date(2027, 6, 9), false),
    (date(2027, 7, 28), false),
    (date(2027, 9, 15), false),
    (date(2027, 10, 27), false),
    (date(2027, 11, 17), false),
];

const INFLATION: &[CivilDate] = &[
    date(2026, 12, 10),
    date(2027, 1, 13),
    date(2027, 2, 11),
    date(2027, 3, 10),
    date(2027, 4, 13),
    date(2027, 5, 12),
    date(2027, 6, 10),
    date(2027, 7, 14),
    date(2027, 8, 11),
    date(2027, 9, 14),
    date(2027, 10, 14),
    date(2027, 11, 10),
];

const JOBS: &[CivilDate] = &[
    date(2026, 12, 4),
    date(2027, 1, 8),
    date(2027, 2, 5),
    date(2027, 3, 5),
    date(2027, 4, 2),
    date(2027, 5, 7),
    date(2027, 6, 4),
    date(2027, 7, 2),
    date(2027, 8, 6),
    date(2027, 9, 3),
    date(2027, 10, 8),
    date(2027, 11, 5),
];

/// Who each kind of event moves most.
#[derive(Debug, Clone, Copy)]
enum Movers {
    /// US data and rates: the markets the news rules move as risk assets or havens.
    Macro,
    /// Positioning: the markets whose futures it reports.
    Positioned,
    /// Expiries: bitcoin and ether, whose options and futures expire.
    Expiring,
}

impl Movers {
    fn markets(self) -> Vec<InstrumentId> {
        match self {
            Self::Macro => TRACKED
                .iter()
                .filter(|market| market.macro_role != MacroRole::None)
                .map(|market| market.id())
                .collect(),
            Self::Positioned => CotMarket::ALL
                .iter()
                .filter_map(|market| market.instrument())
                .collect(),
            Self::Expiring => CotMarket::ALL
                .iter()
                .filter(|market| matches!(market, CotMarket::Bitcoin | CotMarket::Ether))
                .filter_map(|market| market.instrument())
                .collect(),
        }
    }
}

/// An event before it is served: who it moves is listed as it is served.
struct Scheduled {
    kind: EventKind,
    importance: EventImportance,
    at: Timestamp,
    movers: Movers,
    note: Option<EventNote>,
    tentative: bool,
    bank: Option<CentralBank>,
    approximate_time: bool,
}

impl Scheduled {
    /// An event at an exact time, not a rate decision.
    const fn exact(
        kind: EventKind,
        importance: EventImportance,
        at: Timestamp,
        movers: Movers,
        note: Option<EventNote>,
        tentative: bool,
    ) -> Self {
        Self {
            kind,
            importance,
            at,
            movers,
            note,
            tentative,
            bank: None,
            approximate_time: false,
        }
    }

    /// `bank`'s rate decision on `day`, at the time it announces them.
    fn decision(bank: CentralBank, day: CivilDate, projections: bool, tentative: bool) -> Self {
        let (zone, hour, minute, approximate_time, importance) = decision_time(bank);
        Self {
            kind: EventKind::RateDecision,
            importance,
            at: zone.at(day, hour, minute),
            movers: Movers::Macro,
            note: projections.then_some(EventNote::Projections),
            tentative,
            bank: Some(bank),
            approximate_time,
        }
    }
}

impl From<Scheduled> for CalendarEvent {
    fn from(event: Scheduled) -> Self {
        let id = match event.bank {
            Some(bank) => format!(
                "{}-{}-{}",
                event.kind.as_str(),
                bank.as_str(),
                event.at.unix_ms()
            ),
            None => format!("{}-{}", event.kind.as_str(), event.at.unix_ms()),
        };
        Self {
            id,
            kind: event.kind,
            importance: event.importance,
            at_ms: event.at,
            markets: event.movers.markets(),
            note: event.note,
            tentative: event.tentative,
            bank: event.bank,
            approximate_time: event.approximate_time,
            economic: None,
        }
    }
}

/// When `bank` announces its decisions and how much they move markets: the Fed's at 14:00 in
/// New York, the ECB's at 14:15 in Frankfurt, the BoJ's about noon in Tokyo, set no earlier.
const fn decision_time(bank: CentralBank) -> (Zone, i64, i64, bool, EventImportance) {
    match bank {
        CentralBank::Fed => (Zone::NewYork, 14, 0, false, EventImportance::High),
        CentralBank::Ecb => (Zone::Frankfurt, 14, 15, false, EventImportance::Medium),
        CentralBank::Boj => (Zone::Tokyo, 12, 0, true, EventImportance::Medium),
    }
}

/// Every event in `span`, in time order, as known at `now`, with the banks' `meetings`.
pub fn events(span: Span, now: Timestamp, meetings: &[Meeting]) -> Vec<CalendarEvent> {
    let mut events: Vec<Scheduled> = Vec::new();
    let mut previous: Option<Timestamp> = None;
    for (day, projections) in RATE_DECISIONS {
        // Each date is confirmed at the meeting before it; the first listed already was.
        let event = Scheduled::decision(
            CentralBank::Fed,
            *day,
            *projections,
            previous.is_some_and(|before| before > now),
        );
        previous = Some(event.at);
        events.push(event);
    }
    // The Fed's schedule is kept in code, so a stored Fed meeting is never listed twice.
    events.extend(
        meetings
            .iter()
            .filter(|meeting| meeting.bank != CentralBank::Fed)
            .map(|meeting| {
                Scheduled::decision(meeting.bank, meeting.day, meeting.projections, false)
            }),
    );
    for (list, kind) in [(INFLATION, EventKind::Inflation), (JOBS, EventKind::Jobs)] {
        for day in list {
            events.push(Scheduled::exact(
                kind,
                EventImportance::High,
                Zone::NewYork.at(*day, 8, 30),
                Movers::Macro,
                None,
                false,
            ));
        }
    }
    // From the Tuesday whose release a holiday may move into the span.
    let first = span.start.date().add_days(-6);
    let last = span.end.date();
    let mut tuesday = first.next(Weekday::Tuesday);
    while tuesday <= last {
        let release = release_of(tuesday);
        events.push(Scheduled::exact(
            EventKind::PositioningRelease,
            EventImportance::Low,
            release.at,
            Movers::Positioned,
            release.delayed.then_some(EventNote::Delayed),
            release.at.date() > POSITIONING_PUBLISHED_UNTIL,
        ));
        tuesday = tuesday.add_days(7);
    }
    let mut month = first.first_of_month();
    while month <= last {
        let friday = month.last_of_month().last(Weekday::Friday);
        let quarterly = month.month % 3 == 0;
        events.push(Scheduled::exact(
            EventKind::OptionsExpiry,
            if quarterly {
                EventImportance::High
            } else {
                EventImportance::Medium
            },
            Zone::Utc.at(friday, 8, 0),
            Movers::Expiring,
            quarterly.then_some(EventNote::Quarterly),
            false,
        ));
        events.push(Scheduled::exact(
            EventKind::FuturesExpiry,
            EventImportance::Low,
            Zone::London.at(friday, 16, 0),
            Movers::Expiring,
            quarterly.then_some(EventNote::Quarterly),
            false,
        ));
        month = month.next_month();
    }
    events.retain(|event| span.contains(event.at));
    events.sort_by_key(|event| {
        (
            event.at,
            event.kind as usize,
            event.bank.map(|bank| bank as usize),
        )
    });
    events.into_iter().map(CalendarEvent::from).collect()
}

/// The first event at or after `now` that may move `instrument` and matters at least `floor`,
/// within `within`.
pub fn next_for(
    instrument: &InstrumentId,
    now: Timestamp,
    within: Duration,
    floor: EventImportance,
    meetings: &[Meeting],
) -> Option<CalendarEvent> {
    let span = Span::new(now, now + within)?;
    events(span, now, meetings)
        .into_iter()
        .find(|event| event.importance.rank() >= floor.rank() && event.markets.contains(instrument))
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct CalendarQuery {
    /// The start of the span.
    start_ms: Timestamp,
    /// Its end, after the start and at most 92 days later.
    end_ms: Timestamp,
    /// Comma-separated uppercase ISO2 country codes (e.g. `US,EU,GB`); omit for all countries.
    #[serde(default)]
    countries: Option<String>,
    /// Comma-separated importance levels (`low,medium,high`); omit for all levels.
    #[serde(default)]
    importance: Option<String>,
    /// Comma-separated sectors (`prices,jobs,money,...`); omit for all sectors.
    #[serde(default)]
    sectors: Option<String>,
    /// Whether to include Dexera's crypto options/futures expiries and weekly positioning
    /// releases. Defaults to true.
    #[serde(default)]
    include_crypto: Option<bool>,
}

fn parse_countries(raw: Option<&str>) -> Option<Vec<String>> {
    let Some(raw) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Some(Vec::new());
    };
    let mut out = Vec::new();
    for part in raw.split(',') {
        let code = part.trim().to_ascii_uppercase();
        if code.len() != 2 || !code.bytes().all(|b| b.is_ascii_uppercase()) {
            return None;
        }
        if !out.contains(&code) {
            out.push(code);
        }
    }
    (out.len() <= MAX_COUNTRY_FILTERS).then_some(out)
}

fn parse_importance(raw: Option<&str>) -> Option<Vec<EventImportance>> {
    let Some(raw) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Some(Vec::new());
    };
    let mut out = Vec::new();
    for part in raw.split(',') {
        let level = EventImportance::parse(part.trim())?;
        if !out.contains(&level) {
            out.push(level);
        }
    }
    Some(out)
}

fn parse_sectors(raw: Option<&str>) -> Option<Vec<EconomicSector>> {
    let Some(raw) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Some(Vec::new());
    };
    let mut out = Vec::new();
    for part in raw.split(',') {
        let sector = EconomicSector::parse(part.trim())?;
        if !out.contains(&sector) {
            out.push(sector);
        }
    }
    Some(out)
}

/// Which macro country a built-in placeholder event corresponds to, if any.
const fn builtin_country(event: &CalendarEvent) -> Option<&'static str> {
    match (event.kind, event.bank) {
        (EventKind::RateDecision, Some(CentralBank::Fed))
        | (EventKind::Inflation | EventKind::Jobs, _) => Some("US"),
        (EventKind::RateDecision, Some(CentralBank::Ecb)) => Some("EU"),
        (EventKind::RateDecision, Some(CentralBank::Boj)) => Some("JP"),
        _ => None,
    }
}

/// Which sector a built-in event maps to for sector filtering.
const fn builtin_sector(event: &CalendarEvent) -> EconomicSector {
    match event.kind {
        EventKind::RateDecision => EconomicSector::Money,
        EventKind::Inflation => EconomicSector::Prices,
        EventKind::Jobs => EconomicSector::Jobs,
        EventKind::PositioningRelease | EventKind::OptionsExpiry | EventKind::FuturesExpiry => {
            EconomicSector::Crypto
        }
        EventKind::EconomicRelease => EconomicSector::Other,
    }
}

/// Whether a built-in macro placeholder is already represented by a stored economic release on the
/// same UTC day, so we avoid showing duplicate Fed/ECB/BoJ/CPI/Jobs rows.
fn covered_by_economic(builtin: &CalendarEvent, economic: &[StoredEconomicEvent]) -> bool {
    let Some(country) = builtin_country(builtin) else {
        return false;
    };
    let day = builtin.at_ms.date();
    let expected_sector = builtin_sector(builtin);
    economic.iter().any(|item| {
        item.at_ms.date() == day && item.country == country && item.sector == expected_sector
    })
}

/// Merges built-in crypto/bank schedules with stored economic releases, applying query filters and
/// deduplicating macro placeholders already covered by stored economic releases.
pub fn merge_events(
    builtin: Vec<CalendarEvent>,
    economic: Vec<StoredEconomicEvent>,
    filter: &EconomicFilter,
    include_crypto: bool,
) -> Vec<CalendarEvent> {
    let mut merged: Vec<CalendarEvent> = Vec::with_capacity(builtin.len() + economic.len());
    for event in builtin {
        let is_crypto = matches!(
            event.kind,
            EventKind::PositioningRelease | EventKind::OptionsExpiry | EventKind::FuturesExpiry
        );
        if is_crypto {
            if !include_crypto {
                continue;
            }
            if !filter.importance.is_empty() && !filter.importance.contains(&event.importance) {
                continue;
            }
            if !filter.sectors.is_empty() && !filter.sectors.contains(&EconomicSector::Crypto) {
                continue;
            }
            merged.push(event);
            continue;
        }
        if covered_by_economic(&event, &economic) {
            continue;
        }
        if !filter.importance.is_empty() && !filter.importance.contains(&event.importance) {
            continue;
        }
        if !filter.sectors.is_empty() && !filter.sectors.contains(&builtin_sector(&event)) {
            continue;
        }
        if !filter.countries.is_empty()
            && builtin_country(&event)
                .is_none_or(|country| !filter.countries.iter().any(|c| c == country))
        {
            continue;
        }
        merged.push(event);
    }
    merged.extend(
        economic
            .into_iter()
            .map(StoredEconomicEvent::into_calendar_event),
    );
    merged.sort_by(|left, right| {
        left.at_ms
            .cmp(&right.at_ms)
            .then_with(|| (left.kind as usize).cmp(&(right.kind as usize)))
            .then_with(|| left.id.cmp(&right.id))
    });
    merged
}

/// Scheduled events and macroeconomic releases over a span of at most a quarter.
#[utoipa::path(
    get,
    path = "/v1/intelligence/calendar",
    tag = "intelligence",
    security(("session" = [])),
    params(CalendarQuery),
    responses(
        (status = 200, description = "The span's events", body = CalendarPage),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse)
    )
)]
pub async fn calendar(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<CalendarQuery>, QueryRejection>,
) -> Result<Json<CalendarPage>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let now = state.services()?.clock.now();
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let span = Span::new(query.start_ms, query.end_ms)
        .filter(|span| span.length() <= MAX_SPAN && span.start.unix_ms() >= 0)
        .ok_or(ApiError::InvalidRequest)?;
    let filter = EconomicFilter {
        countries: parse_countries(query.countries.as_deref()).ok_or(ApiError::InvalidRequest)?,
        importance: parse_importance(query.importance.as_deref())
            .ok_or(ApiError::InvalidRequest)?,
        sectors: parse_sectors(query.sectors.as_deref()).ok_or(ApiError::InvalidRequest)?,
    };
    let include_crypto = query.include_crypto.unwrap_or(true);
    let (meetings, meetings_partial) = read_meetings(&state, now).await;
    let builtin = events(span, now, &meetings);
    let (economic, truncated, countries, economic_partial) =
        read_economic(&state, span, &filter, now).await;
    let merged = merge_events(builtin, economic, &filter, include_crypto);
    Ok(Json(CalendarPage {
        start_ms: span.start,
        end_ms: span.end,
        events: merged,
        published_until_ms: PUBLISHED_UNTIL.midnight(),
        partial: meetings_partial || economic_partial,
        truncated,
        countries,
    }))
}

/// Historical and upcoming prints for one economic calendar series.
#[utoipa::path(
    get,
    path = "/v1/intelligence/calendar/events/{event_id}",
    tag = "intelligence",
    security(("session" = [])),
    params(("event_id" = String, Path, description = "Economic calendar series identifier")),
    responses(
        (status = 200, description = "The economic series and its recent prints", body = EconomicEventHistory),
        (status = 400, description = "Malformed event identifier", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No history exists for that event", body = ErrorResponse),
        (status = 503, description = "Economic calendar is unavailable", body = ErrorResponse)
    )
)]
pub async fn calendar_event_history(
    State(state): State<AppState>,
    headers: HeaderMap,
    path: Result<Path<String>, PathRejection>,
) -> Result<Json<EconomicEventHistory>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let Path(event_id) = path.map_err(|_| ApiError::InvalidRequest)?;
    if !valid_event_id(&event_id) {
        return Err(ApiError::InvalidRequest);
    }
    let now = state.services()?.clock.now();
    let economic = state
        .intelligence()?
        .economic()
        .ok_or(ApiError::ContextUnavailable)?;
    let history = economic.history(&event_id, now).await?;
    Ok(Json(history))
}

async fn read_economic(
    state: &AppState,
    span: Span,
    filter: &EconomicFilter,
    now: Timestamp,
) -> (Vec<StoredEconomicEvent>, bool, Vec<CountryCurrency>, bool) {
    let Some(economic) = state
        .intelligence()
        .ok()
        .and_then(super::IntelligenceServices::economic)
    else {
        return (Vec::new(), false, Vec::new(), false);
    };
    let (rows, truncated, rows_partial) = match economic.events(span, filter, MAX_EVENTS).await {
        Ok((rows, truncated)) => (rows, truncated, false),
        Err(_) => {
            tracing::error!("calendar_economic_unreadable");
            (Vec::new(), false, true)
        }
    };
    let countries = match economic.countries(now).await {
        Ok(list) => list.to_vec(),
        Err(_) => Vec::new(),
    };
    (rows, truncated, countries, rows_partial)
}

/// The banks' meetings, and whether they could not be read. Without a meeting source (no
/// `MEETINGS`), there are none to miss.
pub async fn read_meetings(state: &AppState, now: Timestamp) -> (Arc<[Meeting]>, bool) {
    let Some(meetings) = state
        .intelligence()
        .ok()
        .and_then(super::IntelligenceServices::meetings)
    else {
        return (Arc::from([]), false);
    };
    match meetings.all(now).await {
        Ok(all) => (all, false),
        Err(_) => {
            tracing::error!("calendar_meetings_unreadable");
            (Arc::from([]), true)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clock::hours;

    fn utc(year: i64, month: i64, day: i64, hour: i64, minute: i64) -> Timestamp {
        Zone::Utc.at(date(year, month, day), hour, minute)
    }

    fn span(start: Timestamp, end: Timestamp) -> Span {
        Span::new(start, end).unwrap()
    }

    #[test]
    fn times_follow_new_york_and_london_clocks() {
        let now = utc(2026, 12, 8, 12, 0);
        let events = events(
            span(utc(2026, 12, 1, 0, 0), utc(2027, 4, 1, 0, 0)),
            now,
            &[],
        );
        let find = |kind: EventKind, at: Timestamp| {
            events
                .iter()
                .any(|event| event.kind == kind && event.at_ms == at)
        };
        // Winter: New York is UTC-5.
        assert!(find(EventKind::RateDecision, utc(2026, 12, 9, 19, 0)));
        assert!(find(EventKind::Inflation, utc(2026, 12, 10, 13, 30)));
        // 2027-03-14 is the second Sunday of March: New York is UTC-4 for the 17th.
        assert!(find(EventKind::RateDecision, utc(2027, 3, 17, 18, 0)));
        // The delayed release on a Monday, and a computed Friday after it.
        assert!(find(
            EventKind::PositioningRelease,
            utc(2026, 12, 28, 20, 30)
        ));
        assert!(find(EventKind::PositioningRelease, utc(2027, 1, 8, 20, 30)));
        assert!(!find(
            EventKind::PositioningRelease,
            utc(2026, 12, 25, 20, 30)
        ));
        // December 2026's last Friday is the 25th; March 2027's the 26th, quarterly.
        assert!(find(EventKind::OptionsExpiry, utc(2026, 12, 25, 8, 0)));
        assert!(find(EventKind::FuturesExpiry, utc(2026, 12, 25, 16, 0)));
        let march = events
            .iter()
            .find(|event| {
                event.kind == EventKind::OptionsExpiry && event.at_ms == utc(2027, 3, 26, 8, 0)
            })
            .unwrap();
        assert_eq!(march.note, Some(EventNote::Quarterly));
        // London is on summer time from 2027-03-28; the April expiry is at 15:00 UTC.
        let april = super::events(span(utc(2027, 4, 1, 0, 0), utc(2027, 5, 1, 0, 0)), now, &[]);
        assert!(
            april
                .iter()
                .any(|event| event.kind == EventKind::FuturesExpiry
                    && event.at_ms == utc(2027, 4, 30, 15, 0))
        );
        assert!(events.windows(2).all(|pair| pair[0].at_ms <= pair[1].at_ms));
    }

    #[test]
    fn published_releases_are_confirmed_and_later_ones_tentative() {
        let now = utc(2026, 12, 8, 12, 0);
        let releases: Vec<_> = events(
            span(utc(2026, 12, 1, 0, 0), utc(2027, 1, 12, 0, 0)),
            now,
            &[],
        )
        .into_iter()
        .filter(|event| event.kind == EventKind::PositioningRelease)
        .collect();
        let at = |day: CivilDate| {
            releases
                .iter()
                .find(|event| event.at_ms.date() == day)
                .unwrap()
        };
        assert!(!at(date(2026, 12, 4)).tentative);
        let christmas = at(date(2026, 12, 28));
        assert!(!christmas.tentative);
        assert_eq!(christmas.note, Some(EventNote::Delayed));
        // New Year's Day 2027 is a Friday: that week's release is on Monday the 4th.
        assert!(
            releases
                .iter()
                .all(|event| event.at_ms.date() != date(2027, 1, 1))
        );
        let monday = at(date(2027, 1, 4));
        assert_eq!(monday.note, Some(EventNote::Delayed));
        assert!(monday.tentative);
        // A span starting on the weekend still holds the Monday release.
        let weekend = events(span(utc(2027, 1, 2, 0, 0), utc(2027, 1, 5, 0, 0)), now, &[]);
        assert!(
            weekend
                .iter()
                .any(|event| event.kind == EventKind::PositioningRelease
                    && event.at_ms == utc(2027, 1, 4, 20, 30))
        );
    }

    #[test]
    fn the_next_event_for_a_market() {
        let now = utc(2026, 12, 8, 12, 0);
        let btc = InstrumentId::parse("BTC-PERP").unwrap();
        let next = next_for(&btc, now, days(3), EventImportance::High, &[]).unwrap();
        assert_eq!(next.kind, EventKind::RateDecision);
        let doge = InstrumentId::parse("DOGE-PERP").unwrap();
        assert!(next_for(&doge, now, days(3), EventImportance::Low, &[]).is_none());
    }

    #[test]
    fn every_event_moves_tracked_markets() {
        for movers in [Movers::Macro, Movers::Positioned, Movers::Expiring] {
            let markets = movers.markets();
            assert!(!markets.is_empty(), "{movers:?}");
            assert!(markets.iter().all(super::super::lexicon::is_tracked));
        }
    }

    #[test]
    fn a_rate_decision_is_confirmed_once_the_meeting_before_it_is_over() {
        let tentative = |now: Timestamp| {
            events(span(utc(2027, 1, 1, 0, 0), utc(2027, 2, 1, 0, 0)), now, &[])
                .into_iter()
                .find(|event| event.kind == EventKind::RateDecision)
                .unwrap()
                .tentative
        };
        assert!(tentative(utc(2026, 12, 8, 12, 0)));
        assert!(!tentative(utc(2026, 12, 9, 19, 0) + hours(1)));
    }

    #[test]
    fn every_published_date_is_before_the_published_limit() {
        let dates = RATE_DECISIONS
            .iter()
            .map(|(day, _)| *day)
            .chain(INFLATION.iter().copied())
            .chain(JOBS.iter().copied())
            .chain([POSITIONING_PUBLISHED_UNTIL]);
        for day in dates {
            assert!(day < PUBLISHED_UNTIL, "{day}");
        }
    }
}
