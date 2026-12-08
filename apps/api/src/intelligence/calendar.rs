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
//! - Weekly positioning: Fridays at 15:30 New York time, December 2026 as published
//!   (<https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm>); later
//!   Fridays are computed and marked tentative until the 2027 schedule is out. A Friday that is a
//!   federal holiday moves to the Monday after, as the agency does.
//!
//! Computed: monthly crypto options expiry (the month's last Friday, 08:00 UTC, quarterly in
//! March, June, September and December) and monthly bitcoin futures expiry (the month's last
//! Friday, 16:00 London time).
//!
//! [ADR 0020]: ../../../../docs/decisions/0020-market-context-sources.md

use std::time::Duration;

use axum::{
    Json,
    extract::{Query, State, rejection::QueryRejection},
    http::HeaderMap,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use super::{
    SourceId, SourceKind, StoredField,
    source::{Licence, SourceDescriptor},
};
use crate::{
    AppState, auth,
    clock::{CivilDate, DAY, Timestamp},
    error::{ApiError, ErrorResponse},
    market::InstrumentId,
    schema::wire_enum,
};

/// The longest span one read covers: a quarter.
pub const MAX_SPAN: Duration = Duration::from_secs(92 * 24 * 60 * 60);
/// The published schedules run to here: the Fed lists no meeting after November 2027 yet, so the
/// other lists stop here too. Later events are computed only.
pub const PUBLISHED_UNTIL: CivilDate = CivilDate {
    year: 2027,
    month: 12,
    day: 1,
};

pub const CALENDAR: SourceDescriptor = SourceDescriptor {
    id: SourceId::Calendar,
    name: "Published schedules",
    kind: SourceKind::Schedule,
    home_url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
    cadence: Duration::from_secs(365 * 24 * 60 * 60),
    licence: Licence {
        stores: &[StoredField::Dates],
        rewriting: false,
        terms_url: "https://www.usa.gov/government-copyright",
        note: "Dates published in advance by US government agencies, in the public domain, and expiries computed from exchange rules. Facts only; nothing is copied.",
    },
};

wire_enum! {
    /// What a scheduled event is.
    EventKind {
        /// A US central bank rate decision.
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
    }
}

wire_enum! {
    EventImportance {
        Low = "low",
        Medium = "medium",
        High = "high",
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
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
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
}

/// The events of a span, in time order.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CalendarPage {
    pub start_ms: Timestamp,
    pub end_ms: Timestamp,
    pub events: Vec<CalendarEvent>,
    /// Published schedules are known to here; after it only computed events are listed.
    pub published_until_ms: Timestamp,
}

/// `(year, month, day)` of each US rate decision, and whether projections come with it.
const RATE_DECISIONS: &[((i64, i64, i64), bool)] = &[
    ((2026, 12, 9), true),
    ((2027, 1, 27), false),
    ((2027, 3, 17), false),
    ((2027, 4, 28), false),
    ((2027, 6, 9), false),
    ((2027, 7, 28), false),
    ((2027, 9, 15), false),
    ((2027, 10, 27), false),
    ((2027, 11, 17), false),
];

const INFLATION: &[(i64, i64, i64)] = &[
    (2026, 12, 10),
    (2027, 1, 13),
    (2027, 2, 11),
    (2027, 3, 10),
    (2027, 4, 13),
    (2027, 5, 12),
    (2027, 6, 10),
    (2027, 7, 14),
    (2027, 8, 11),
    (2027, 9, 14),
    (2027, 10, 14),
    (2027, 11, 10),
];

const JOBS: &[(i64, i64, i64)] = &[
    (2026, 12, 4),
    (2027, 1, 8),
    (2027, 2, 5),
    (2027, 3, 5),
    (2027, 4, 2),
    (2027, 5, 7),
    (2027, 6, 4),
    (2027, 7, 2),
    (2027, 8, 6),
    (2027, 9, 3),
    (2027, 10, 8),
    (2027, 11, 5),
];

/// Positioning releases as published, with whether a holiday delayed them. Later ones are every
/// Friday, tentatively.
const POSITIONING_RELEASES: &[((i64, i64, i64), bool)] = &[
    ((2026, 12, 4), false),
    ((2026, 12, 11), false),
    ((2026, 12, 18), false),
    ((2026, 12, 28), true),
];

const fn date(year: i64, month: i64, day: i64) -> CivilDate {
    CivilDate { year, month, day }
}

/// The `nth` (1-based) Sunday of a month, or the last when `nth` is 0.
fn sunday(year: i64, month: i64, nth: i64) -> i64 {
    if nth == 0 {
        let next = if month == 12 {
            date(year + 1, 1, 1)
        } else {
            date(year, month + 1, 1)
        };
        let last = next.days() - 1;
        return last - (CivilDate::from_days(last).weekday() as i64 + 1) % 7;
    }
    let first = date(year, month, 1).days();
    let offset = (6 - CivilDate::from_days(first).weekday() as i64).rem_euclid(7);
    first + offset + (nth - 1) * 7
}

/// New York's offset from UTC in hours on a day: daylight time from the second Sunday of March
/// to the first Sunday of November.
fn new_york_offset(day: i64) -> i64 {
    let year = CivilDate::from_days(day).year;
    if day >= sunday(year, 3, 2) && day < sunday(year, 11, 1) {
        -4
    } else {
        -5
    }
}

/// London's: summer time from the last Sunday of March to the last Sunday of October.
fn london_offset(day: i64) -> i64 {
    let year = CivilDate::from_days(day).year;
    i64::from(day >= sunday(year, 3, 0) && day < sunday(year, 10, 0))
}

fn at(day: i64, hour: i64, minute: i64, offset: i64) -> Timestamp {
    Timestamp::from_unix_ms(
        day * DAY.as_millis() as i64 + ((hour - offset) * 60 + minute) * 60 * 1000,
    )
}

fn markets(ids: &[&str]) -> Vec<InstrumentId> {
    ids.iter()
        .filter_map(|id| InstrumentId::parse(id))
        .collect()
}

const MACRO: &[&str] = &["BTC-PERP", "ETH-PERP", "SOL-PERP", "PAXG-PERP"];
const POSITIONED: &[&str] = &["BTC-PERP", "ETH-PERP", "SOL-PERP", "XRP-PERP", "PAXG-PERP"];
const EXPIRING: &[&str] = &["BTC-PERP", "ETH-PERP"];

fn event(
    kind: EventKind,
    importance: EventImportance,
    at_ms: Timestamp,
    ids: &[&str],
    note: Option<EventNote>,
    tentative: bool,
) -> CalendarEvent {
    CalendarEvent {
        id: format!("{}-{}", kind.as_str(), at_ms.unix_ms()),
        kind,
        importance,
        at_ms,
        markets: markets(ids),
        note,
        tentative,
    }
}

/// Whether a day is a US federal holiday on a fixed date, as observed: one on a Saturday is
/// observed the Friday before, one on a Sunday the Monday after. The positioning release only
/// ever falls on these (the floating holidays are Mondays and Thursdays).
fn fixed_holiday(day: i64) -> bool {
    const FIXED: &[(i64, i64)] = &[(1, 1), (6, 19), (7, 4), (11, 11), (12, 25)];
    let observed = |civil: CivilDate| FIXED.contains(&(civil.month, civil.day));
    // Monday is 0.
    match CivilDate::from_days(day).weekday() {
        4 => observed(CivilDate::from_days(day)) || observed(CivilDate::from_days(day + 1)),
        0 => observed(CivilDate::from_days(day)) || observed(CivilDate::from_days(day - 1)),
        5 | 6 => false,
        _ => observed(CivilDate::from_days(day)),
    }
}

/// The last Friday of a month, as a day count.
fn last_friday(year: i64, month: i64) -> i64 {
    let next = if month == 12 {
        date(year + 1, 1, 1)
    } else {
        date(year, month + 1, 1)
    };
    let last = next.days() - 1;
    last - (CivilDate::from_days(last).weekday() as i64 - 4).rem_euclid(7)
}

/// Every event in `[start, end)`, in time order, as known at `now`.
pub fn events(start: Timestamp, end: Timestamp, now: Timestamp) -> Vec<CalendarEvent> {
    let mut events = Vec::new();
    // From the Friday before, whose release a holiday may move into the span.
    let first_day = start.day() - 4;
    let last_day = end.day() + 1;
    let mut previous: Option<Timestamp> = None;
    for ((year, month, day), projections) in RATE_DECISIONS {
        let day = date(*year, *month, *day).days();
        let at_ms = at(day, 14, 0, new_york_offset(day));
        events.push(event(
            EventKind::RateDecision,
            EventImportance::High,
            at_ms,
            MACRO,
            projections.then_some(EventNote::Projections),
            // Each date is confirmed at the meeting before it; the first listed already was.
            previous.is_some_and(|before| before > now),
        ));
        previous = Some(at_ms);
    }
    for (list, kind) in [(INFLATION, EventKind::Inflation), (JOBS, EventKind::Jobs)] {
        for (year, month, day) in list {
            let day = date(*year, *month, *day).days();
            events.push(event(
                kind,
                EventImportance::High,
                at(day, 8, 30, new_york_offset(day)),
                MACRO,
                None,
                false,
            ));
        }
    }
    let mut last_published = 0;
    for ((year, month, day), delayed) in POSITIONING_RELEASES {
        let day = date(*year, *month, *day).days();
        last_published = last_published.max(day);
        events.push(event(
            EventKind::PositioningRelease,
            EventImportance::Low,
            at(day, 15, 30, new_york_offset(day)),
            POSITIONED,
            delayed.then_some(EventNote::Delayed),
            false,
        ));
    }
    for day in first_day..=last_day {
        let civil = CivilDate::from_days(day);
        // Fridays after the published releases' week, until the 2027 schedule is out. A holiday
        // moves the release to the Monday after.
        if civil.weekday() == 4 && day > last_published + 3 {
            let delayed = fixed_holiday(day);
            let release = if delayed { day + 3 } else { day };
            events.push(event(
                EventKind::PositioningRelease,
                EventImportance::Low,
                at(release, 15, 30, new_york_offset(release)),
                POSITIONED,
                delayed.then_some(EventNote::Delayed),
                true,
            ));
        }
        if day == last_friday(civil.year, civil.month) {
            let quarterly = civil.month % 3 == 0;
            events.push(event(
                EventKind::OptionsExpiry,
                if quarterly {
                    EventImportance::High
                } else {
                    EventImportance::Medium
                },
                at(day, 8, 0, 0),
                EXPIRING,
                quarterly.then_some(EventNote::Quarterly),
                false,
            ));
            events.push(event(
                EventKind::FuturesExpiry,
                EventImportance::Low,
                at(day, 16, 0, london_offset(day)),
                EXPIRING,
                quarterly.then_some(EventNote::Quarterly),
                false,
            ));
        }
    }
    events.retain(|event| (start..end).contains(&event.at_ms));
    events.sort_by_key(|event| (event.at_ms, event.kind as usize));
    events
}

/// The first event at or after `now` that may move `instrument` and matters at least `floor`,
/// within `within`.
pub fn next_for(
    instrument: &InstrumentId,
    now: Timestamp,
    within: Duration,
    floor: EventImportance,
) -> Option<CalendarEvent> {
    events(now, now + within, now).into_iter().find(|event| {
        event.importance as usize >= floor as usize && event.markets.contains(instrument)
    })
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct CalendarQuery {
    /// The start of the span.
    start_ms: Timestamp,
    /// Its end, after the start and at most 92 days later.
    end_ms: Timestamp,
}

/// Scheduled events over a span of at most a quarter.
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
    let span = query.end_ms.unix_ms() - query.start_ms.unix_ms();
    if span <= 0 || span > MAX_SPAN.as_millis() as i64 || query.start_ms.unix_ms() < 0 {
        return Err(ApiError::InvalidRequest);
    }
    Ok(Json(CalendarPage {
        start_ms: query.start_ms,
        end_ms: query.end_ms,
        events: events(query.start_ms, query.end_ms, now),
        published_until_ms: Timestamp::from_unix_ms(
            PUBLISHED_UNTIL.days() * DAY.as_millis() as i64,
        ),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utc(year: i64, month: i64, day: i64, hour: i64, minute: i64) -> Timestamp {
        at(date(year, month, day).days(), hour, minute, 0)
    }

    #[test]
    fn times_follow_new_york_and_london_clocks() {
        let now = utc(2026, 12, 8, 12, 0);
        let events = events(utc(2026, 12, 1, 0, 0), utc(2027, 4, 1, 0, 0), now);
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
        let april = super::events(utc(2027, 4, 1, 0, 0), utc(2027, 5, 1, 0, 0), now);
        assert!(
            april
                .iter()
                .any(|event| event.kind == EventKind::FuturesExpiry
                    && event.at_ms == utc(2027, 4, 30, 15, 0))
        );
        assert!(events.windows(2).all(|pair| pair[0].at_ms <= pair[1].at_ms));
    }

    #[test]
    fn the_next_event_for_a_market() {
        let now = utc(2026, 12, 8, 12, 0);
        let btc = InstrumentId::parse("BTC-PERP").unwrap();
        let next = next_for(
            &btc,
            now,
            Duration::from_secs(3 * 86_400),
            EventImportance::High,
        )
        .unwrap();
        assert_eq!(next.kind, EventKind::RateDecision);
        let doge = InstrumentId::parse("DOGE-PERP").unwrap();
        assert!(
            next_for(
                &doge,
                now,
                Duration::from_secs(3 * 86_400),
                EventImportance::Low
            )
            .is_none()
        );
    }

    #[test]
    fn a_holiday_moves_the_release_to_monday() {
        let now = utc(2026, 12, 8, 12, 0);
        let releases: Vec<_> = events(utc(2026, 12, 29, 0, 0), utc(2027, 1, 12, 0, 0), now)
            .into_iter()
            .filter(|event| event.kind == EventKind::PositioningRelease)
            .collect();
        // New Year's Day 2027 is a Friday: that week's release is on Monday the 4th.
        assert!(
            !releases
                .iter()
                .any(|event| event.at_ms == utc(2027, 1, 1, 20, 30))
        );
        let monday = releases
            .iter()
            .find(|event| event.at_ms == utc(2027, 1, 4, 20, 30))
            .unwrap();
        assert_eq!(monday.note, Some(EventNote::Delayed));
        assert!(monday.tentative);
        // Christmas 2027 is a Saturday, observed on Friday the 24th; 1 January 2028 too, on the
        // 31st.
        assert!(fixed_holiday(date(2027, 12, 24).days()));
        assert!(fixed_holiday(date(2027, 12, 31).days()));
        // Independence Day 2027 is a Sunday, observed on Monday the 5th.
        assert!(fixed_holiday(date(2027, 7, 5).days()));
        assert!(!fixed_holiday(date(2027, 1, 8).days()));
        // A span starting on the weekend still holds the Monday release.
        let weekend = events(utc(2027, 1, 2, 0, 0), utc(2027, 1, 5, 0, 0), now);
        assert!(
            weekend
                .iter()
                .any(|event| event.kind == EventKind::PositioningRelease
                    && event.at_ms == utc(2027, 1, 4, 20, 30))
        );
    }

    #[test]
    fn a_rate_decision_is_confirmed_once_the_meeting_before_it_is_over() {
        let tentative = |now: Timestamp| {
            events(utc(2027, 1, 1, 0, 0), utc(2027, 2, 1, 0, 0), now)
                .into_iter()
                .find(|event| event.kind == EventKind::RateDecision)
                .unwrap()
                .tentative
        };
        assert!(tentative(utc(2026, 12, 8, 12, 0)));
        assert!(!tentative(utc(2026, 12, 10, 12, 0)));
    }

    #[test]
    fn every_published_date_is_before_the_published_limit() {
        let limit = PUBLISHED_UNTIL.days();
        let dates = RATE_DECISIONS
            .iter()
            .map(|(day, _)| *day)
            .chain(INFLATION.iter().copied())
            .chain(JOBS.iter().copied())
            .chain(POSITIONING_RELEASES.iter().map(|(day, _)| *day));
        for (year, month, day) in dates {
            assert!(
                date(year, month, day).days() < limit,
                "{year}-{month}-{day}"
            );
        }
    }
}
