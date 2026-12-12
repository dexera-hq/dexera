//! Economic calendar HTTP source adapter (`biquote.io`), strictly validating every field and
//! skipping malformed records rather than dropping the whole feed.

use serde::Deserialize;

use super::{
    EconomicEventType, EconomicMultiplier, EconomicSector, EconomicUnit, MAX_DIGITS,
    MAX_EVENT_ID_BYTES, MAX_ID_BYTES, MAX_TITLE_CHARS, StoredEconomicDetail, StoredEconomicEvent,
};
use crate::{
    clock::{CivilDate, Timestamp, Zone},
    intelligence::{
        SourceId,
        calendar::EventImportance,
        source::{Licence, SourceDescriptor},
    },
};

/// Maximum response size accepted for a calendar span fetch (1 MiB).
pub const MAX_FEED_BYTES: usize = 1024 * 1024;
/// Maximum response size accepted for one series history fetch (128 KiB).
pub const MAX_HISTORY_BYTES: usize = 128 * 1024;
/// Maximum events requested per calendar span call.
pub const PAGE_LIMIT: usize = 1_000;

/// Descriptor for an economic calendar HTTP API.
#[derive(Debug, Clone, Copy)]
pub struct EconomicFeed {
    pub source: SourceDescriptor,
    pub base_url: &'static str,
}

/// `biquote.io`'s public economic calendar JSON API: free, keyless, conditional GET (`ETag`),
/// commercial display and caching permitted with no mandatory attribution.
pub const BIQUOTE: EconomicFeed = EconomicFeed {
    source: SourceDescriptor {
        id: SourceId::EconomicCalendar,
        name: "biquote economic calendar",
        home_url: "https://biquote.io/calendar/",
        licence: Licence {
            terms_url: "https://biquote.io/terms.html",
            note: "Free keyless economic calendar API permitting commercial and non-commercial in-product display, caching and storage without mandatory attribution. No SLA; Dexera keeps stored occurrences and falls back to built-in schedules when unreachable.",
        },
    },
    base_url: "https://biquote.io/api/calendar",
};

/// Calendar span URL for `[from, to]` inclusive dates.
pub fn span_url(feed: &EconomicFeed, from: CivilDate, to: CivilDate) -> String {
    format!("{}?from={from}&to={to}&limit={PAGE_LIMIT}", feed.base_url)
}

/// Per-series history URL; callers must validate `event_id` with `valid_event_id` first.
pub fn history_url(feed: &EconomicFeed, event_id: &str) -> String {
    format!("{}/{event_id}/history", feed.base_url)
}

/// Whether `value` is a safe occurrence or series id (`[A-Za-z0-9:._-]`, bounded).
pub fn valid_id(value: &str, max_bytes: usize) -> bool {
    !value.is_empty()
        && value.len() <= max_bytes
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-' | b'.'))
        && !value.contains("..")
}

/// Whether `event_id` is safe to interpolate into a history URL path segment.
pub fn valid_event_id(event_id: &str) -> bool {
    valid_id(event_id, MAX_EVENT_ID_BYTES)
}

/// Result of parsing a calendar JSON document.
#[derive(Debug, Default)]
pub struct ParsedCalendar {
    pub events: Vec<StoredEconomicEvent>,
    pub invalid: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawEvent {
    id: Option<String>,
    event_id: Option<String>,
    time: Option<String>,
    period: Option<String>,
    country_code: Option<String>,
    currency: Option<String>,
    name: Option<String>,
    importance: Option<String>,
    #[serde(rename = "type")]
    event_type: Option<String>,
    sector: Option<String>,
    unit: Option<String>,
    multiplier: Option<String>,
    digits: Option<i64>,
    actual: Option<f64>,
    forecast: Option<f64>,
    previous: Option<f64>,
    revised_previous: Option<f64>,
    revision: Option<i64>,
    time_mode: Option<String>,
}

/// Malformed economic calendar JSON payload.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ParseError;

/// Parses a `biquote.io` calendar JSON array, skipping malformed records.
pub fn parse_events(bytes: &[u8]) -> Result<ParsedCalendar, ParseError> {
    let raw: Vec<RawEvent> = serde_json::from_slice(bytes).map_err(|_| ParseError)?;
    let mut parsed = ParsedCalendar::default();
    for item in raw {
        match convert(item) {
            Some(event) if !parsed.events.iter().any(|known| known.id == event.id) => {
                parsed.events.push(event);
            }
            Some(_) => {}
            None => parsed.invalid += 1,
        }
    }
    Ok(parsed)
}

fn convert(raw: RawEvent) -> Option<StoredEconomicEvent> {
    let id = raw.id?.trim().to_owned();
    if !valid_id(&id, MAX_ID_BYTES) {
        return None;
    }
    let event_id = raw.event_id?.trim().to_owned();
    if !valid_event_id(&event_id) {
        return None;
    }
    let at_ms = parse_iso_utc(raw.time.as_deref()?)?;
    let period_ms = match raw.period.as_deref() {
        Some(value) if !value.trim().is_empty() => parse_iso_utc(value),
        _ => None,
    };
    let country = raw.country_code?.trim().to_ascii_uppercase();
    if country.len() != 2 || !country.bytes().all(|b| b.is_ascii_uppercase()) {
        return None;
    }
    let currency = raw.currency?.trim().to_ascii_uppercase();
    if currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_uppercase()) {
        return None;
    }
    let title: String = raw
        .name?
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_TITLE_CHARS)
        .collect();
    if title.is_empty() {
        return None;
    }
    let importance = match raw.importance.as_deref().map(str::trim) {
        Some("high") => EventImportance::High,
        Some("medium") => EventImportance::Medium,
        Some("low") | Some("none") | None => EventImportance::Low,
        _ => return None,
    };
    let event_type = match raw.event_type.as_deref().map(str::trim) {
        Some("indicator") | None => EconomicEventType::Indicator,
        Some("event") => EconomicEventType::Event,
        Some("holiday") => EconomicEventType::Holiday,
        _ => EconomicEventType::Event,
    };
    let sector = parse_sector(raw.sector.as_deref());
    let unit = parse_unit(raw.unit.as_deref());
    let multiplier = parse_multiplier(raw.multiplier.as_deref());
    let digits = raw
        .digits
        .and_then(|value| u8::try_from(value).ok())
        .map_or(2, |value| value.min(MAX_DIGITS));
    let actual = finite(raw.actual)?;
    let forecast = finite(raw.forecast)?;
    let previous = finite(raw.previous)?;
    let revised_previous = finite(raw.revised_previous)?;
    let revision = raw
        .revision
        .and_then(|value| i32::try_from(value).ok())
        .unwrap_or(0);
    let time_mode = raw.time_mode.as_deref().map(str::trim);
    let tentative = time_mode == Some("tentative");
    let approximate_time = time_mode == Some("date");

    Some(StoredEconomicEvent {
        id,
        event_id,
        at_ms,
        country,
        currency,
        importance,
        sector,
        detail: StoredEconomicDetail {
            title,
            event_type,
            period_ms,
            unit,
            multiplier,
            digits,
            actual,
            forecast,
            previous,
            revised_previous,
            revision,
            tentative,
            approximate_time,
        },
    })
}

/// Accepts `None` or a finite float; rejects `NaN` / infinity.
fn finite(value: Option<f64>) -> Option<Option<f64>> {
    match value {
        None => Some(None),
        Some(v) if v.is_finite() => Some(Some(v)),
        Some(_) => None,
    }
}

fn parse_sector(value: Option<&str>) -> EconomicSector {
    match value.map(str::trim) {
        Some("prices") => EconomicSector::Prices,
        Some("jobs") => EconomicSector::Jobs,
        Some("money") => EconomicSector::Money,
        Some("gdp") => EconomicSector::Gdp,
        Some("business") => EconomicSector::Business,
        Some("consumer") => EconomicSector::Consumer,
        Some("housing") => EconomicSector::Housing,
        Some("trade") => EconomicSector::Trade,
        Some("government") => EconomicSector::Government,
        Some("market") => EconomicSector::Market,
        Some("crypto") => EconomicSector::Crypto,
        _ => EconomicSector::Other,
    }
}

fn parse_unit(value: Option<&str>) -> EconomicUnit {
    match value.map(str::trim) {
        Some("percent") => EconomicUnit::Percent,
        Some("currency") => EconomicUnit::Currency,
        Some("usd") => EconomicUnit::Usd,
        Some("barrel") => EconomicUnit::Barrel,
        Some("job") => EconomicUnit::Job,
        Some("people") => EconomicUnit::People,
        Some("cubicfeet") | Some("cubic_feet") => EconomicUnit::CubicFeet,
        _ => EconomicUnit::None,
    }
}

fn parse_multiplier(value: Option<&str>) -> EconomicMultiplier {
    match value.map(str::trim) {
        Some("thousands") => EconomicMultiplier::Thousands,
        Some("millions") => EconomicMultiplier::Millions,
        Some("billions") => EconomicMultiplier::Billions,
        Some("trillions") => EconomicMultiplier::Trillions,
        _ => EconomicMultiplier::None,
    }
}

/// Parses an ISO-8601 UTC timestamp such as `2026-12-10T13:30:00Z` (with optional fractional
/// seconds or `+00:00` suffix).
pub fn parse_iso_utc(input: &str) -> Option<Timestamp> {
    let trimmed = input.trim();
    let (date_part, rest) = trimmed.split_once('T')?;
    let date = CivilDate::parse_iso(date_part)?;
    let time_part = rest
        .strip_suffix('Z')
        .or_else(|| rest.strip_suffix("+00:00"))
        .or_else(|| rest.strip_suffix("-00:00"))?;
    let time_main = time_part.split('.').next()?;
    let mut pieces = time_main.split(':');
    let hour: i64 = pieces.next()?.parse().ok()?;
    let minute: i64 = pieces.next()?.parse().ok()?;
    let second: i64 = pieces.next()?.parse().ok()?;
    if pieces.next().is_some()
        || !(0..=23).contains(&hour)
        || !(0..=59).contains(&minute)
        || !(0..=59).contains(&second)
    {
        return None;
    }
    let base = Zone::Utc.at(date, hour, minute);
    Some(Timestamp::from_unix_ms(base.unix_ms() + second * 1_000))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_real_biquote_shape_and_skips_malformed_rows() {
        let json = br#"[
            {
                "id": "a:277446",
                "eventId": "a:840030001",
                "time": "2026-12-15T13:30:00Z",
                "period": "2026-11-01T00:00:00Z",
                "countryCode": "US",
                "currency": "USD",
                "name": "PPI m/m",
                "importance": "high",
                "type": "indicator",
                "sector": "prices",
                "unit": "percent",
                "multiplier": "none",
                "digits": 1,
                "actual": 0.5,
                "forecast": 0.4,
                "previous": 0.3,
                "revisedPrevious": 0.2,
                "revision": 1,
                "timeMode": "exact"
            },
            {
                "id": "bad/../../path",
                "eventId": "a:1",
                "time": "2026-12-15T13:30:00Z",
                "countryCode": "US",
                "currency": "USD",
                "name": "Invalid id"
            },
            {
                "id": "a:999",
                "eventId": "a:2",
                "time": "not-a-date",
                "countryCode": "US",
                "currency": "USD",
                "name": "Invalid date"
            }
        ]"#;
        let parsed = parse_events(json).unwrap();
        assert_eq!(parsed.events.len(), 1);
        assert_eq!(parsed.invalid, 2);
        let event = &parsed.events[0];
        assert_eq!(event.id, "a:277446");
        assert_eq!(event.event_id, "a:840030001");
        assert_eq!(event.country, "US");
        assert_eq!(event.currency, "USD");
        assert_eq!(event.importance, EventImportance::High);
        assert_eq!(event.sector, EconomicSector::Prices);
        assert_eq!(event.detail.actual, Some(0.5));
        assert_eq!(event.detail.forecast, Some(0.4));
        assert_eq!(event.detail.revised_previous, Some(0.2));
        assert_eq!(event.detail.unit, EconomicUnit::Percent);
        assert_eq!(event.detail.digits, 1);
    }

    #[test]
    fn rejects_path_traversal_event_ids() {
        assert!(valid_event_id("a:840030001"));
        assert!(valid_event_id("b:gb:monthly-gdp-mom"));
        assert!(!valid_event_id(""));
        assert!(!valid_event_id("../secret"));
        assert!(!valid_event_id("a/b"));
        assert!(!valid_event_id("a?foo=1"));
    }
}
