//! Deterministic mock economic calendar answering `biquote.io`'s JSON endpoints offline
//! (`ECONOMIC_CALENDAR=mock`), for local development and Playwright E2E tests.

use std::sync::Arc;

use async_trait::async_trait;
use serde_json::{Value, json};

use crate::{
    clock::{CivilDate, Clock, Timestamp, Zone},
    intelligence::{
        economic::feed::BIQUOTE,
        fetch::{FetchRequest, Fetched, SourceTransport, Validators},
    },
};

/// Answers `biquote.io/api/calendar` and `/history` deterministically around `clock.now()`.
pub struct MockEconomicCalendar {
    clock: Arc<dyn Clock>,
}

impl MockEconomicCalendar {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self { clock }
    }
}

struct SeriesSpec {
    event_id: &'static str,
    country: &'static str,
    currency: &'static str,
    name: &'static str,
    importance: &'static str,
    event_type: &'static str,
    sector: &'static str,
    unit: &'static str,
    multiplier: &'static str,
    digits: u8,
    day_offset: i64,
    hour_utc: i64,
    minute_utc: i64,
    actual: Option<f64>,
    forecast: Option<f64>,
    previous: Option<f64>,
    revised_previous: Option<f64>,
    base_value: f64,
    step: f64,
}

const SERIES: &[SeriesSpec] = &[
    // Yesterday (released, beat/miss examples)
    SeriesSpec {
        event_id: "mock:us-cpi-mom",
        country: "US",
        currency: "USD",
        name: "CPI m/m",
        importance: "high",
        event_type: "indicator",
        sector: "prices",
        unit: "percent",
        multiplier: "none",
        digits: 1,
        day_offset: -1,
        hour_utc: 13,
        minute_utc: 30,
        actual: Some(0.4),
        forecast: Some(0.2),
        previous: Some(0.3),
        revised_previous: Some(0.2),
        base_value: 0.3,
        step: 0.05,
    },
    SeriesSpec {
        event_id: "mock:us-core-cpi-mom",
        country: "US",
        currency: "USD",
        name: "Core CPI m/m",
        importance: "high",
        event_type: "indicator",
        sector: "prices",
        unit: "percent",
        multiplier: "none",
        digits: 1,
        day_offset: -1,
        hour_utc: 13,
        minute_utc: 30,
        actual: Some(0.2),
        forecast: Some(0.3),
        previous: Some(0.3),
        revised_previous: None,
        base_value: 0.25,
        step: 0.04,
    },
    // Today (released early + upcoming later today, so "Now" divider shows)
    SeriesSpec {
        event_id: "mock:gb-gdp-mom",
        country: "GB",
        currency: "GBP",
        name: "GDP MoM",
        importance: "high",
        event_type: "indicator",
        sector: "gdp",
        unit: "percent",
        multiplier: "none",
        digits: 1,
        day_offset: 0,
        hour_utc: 0,
        minute_utc: 30,
        actual: Some(0.3),
        forecast: Some(0.1),
        previous: Some(0.2),
        revised_previous: Some(0.1),
        base_value: 0.2,
        step: 0.05,
    },
    SeriesSpec {
        event_id: "mock:eu-cpi-yoy",
        country: "EU",
        currency: "EUR",
        name: "CPI y/y",
        importance: "medium",
        event_type: "indicator",
        sector: "prices",
        unit: "percent",
        multiplier: "none",
        digits: 1,
        day_offset: 0,
        hour_utc: 1,
        minute_utc: 0,
        actual: Some(2.4),
        forecast: Some(2.4),
        previous: Some(2.3),
        revised_previous: None,
        base_value: 2.3,
        step: 0.1,
    },
    SeriesSpec {
        event_id: "mock:us-retail-sales",
        country: "US",
        currency: "USD",
        name: "Retail Sales m/m",
        importance: "high",
        event_type: "indicator",
        sector: "consumer",
        unit: "percent",
        multiplier: "none",
        digits: 1,
        day_offset: 0,
        hour_utc: 23,
        minute_utc: 30,
        actual: None,
        forecast: Some(0.5),
        previous: Some(0.4),
        revised_previous: None,
        base_value: 0.4,
        step: 0.1,
    },
    SeriesSpec {
        event_id: "mock:jp-industrial-prod",
        country: "JP",
        currency: "JPY",
        name: "Industrial Production m/m",
        importance: "low",
        event_type: "indicator",
        sector: "business",
        unit: "percent",
        multiplier: "none",
        digits: 1,
        day_offset: 0,
        hour_utc: 23,
        minute_utc: 50,
        actual: None,
        forecast: Some(-0.2),
        previous: Some(0.6),
        revised_previous: None,
        base_value: 0.1,
        step: 0.15,
    },
    // Tomorrow
    SeriesSpec {
        event_id: "mock:us-nfp",
        country: "US",
        currency: "USD",
        name: "Nonfarm Payrolls",
        importance: "high",
        event_type: "indicator",
        sector: "jobs",
        unit: "job",
        multiplier: "thousands",
        digits: 0,
        day_offset: 1,
        hour_utc: 13,
        minute_utc: 30,
        actual: None,
        forecast: Some(185.0),
        previous: Some(172.0),
        revised_previous: Some(168.0),
        base_value: 175.0,
        step: 12.0,
    },
    SeriesSpec {
        event_id: "mock:de-zew",
        country: "DE",
        currency: "EUR",
        name: "ZEW Economic Sentiment",
        importance: "medium",
        event_type: "indicator",
        sector: "business",
        unit: "none",
        multiplier: "none",
        digits: 1,
        day_offset: 1,
        hour_utc: 10,
        minute_utc: 0,
        actual: None,
        forecast: Some(14.5),
        previous: Some(12.1),
        revised_previous: None,
        base_value: 12.0,
        step: 1.5,
    },
    // Later this week / next week
    SeriesSpec {
        event_id: "mock:us-fomc-rate",
        country: "US",
        currency: "USD",
        name: "Fed Interest Rate Decision",
        importance: "high",
        event_type: "indicator",
        sector: "money",
        unit: "percent",
        multiplier: "none",
        digits: 2,
        day_offset: 3,
        hour_utc: 19,
        minute_utc: 0,
        actual: None,
        forecast: Some(4.25),
        previous: Some(4.50),
        revised_previous: None,
        base_value: 4.50,
        step: 0.25,
    },
    SeriesSpec {
        event_id: "mock:cn-pmi",
        country: "CN",
        currency: "CNY",
        name: "Manufacturing PMI",
        importance: "medium",
        event_type: "indicator",
        sector: "business",
        unit: "none",
        multiplier: "none",
        digits: 1,
        day_offset: 5,
        hour_utc: 1,
        minute_utc: 30,
        actual: None,
        forecast: Some(50.4),
        previous: Some(50.1),
        revised_previous: None,
        base_value: 50.0,
        step: 0.3,
    },
    SeriesSpec {
        event_id: "mock:br-cpi",
        country: "BR",
        currency: "BRL",
        name: "IPCA Inflation m/m",
        importance: "medium",
        event_type: "indicator",
        sector: "prices",
        unit: "percent",
        multiplier: "none",
        digits: 2,
        day_offset: 2,
        hour_utc: 12,
        minute_utc: 0,
        actual: None,
        forecast: Some(0.38),
        previous: Some(0.42),
        revised_previous: None,
        base_value: 0.4,
        step: 0.05,
    },
    SeriesSpec {
        event_id: "mock:us-ism-mfg",
        country: "US",
        currency: "USD",
        name: "ISM Manufacturing PMI",
        importance: "high",
        event_type: "indicator",
        sector: "business",
        unit: "none",
        multiplier: "none",
        digits: 1,
        day_offset: 10,
        hour_utc: 15,
        minute_utc: 0,
        actual: None,
        forecast: Some(52.4),
        previous: Some(51.8),
        revised_previous: None,
        base_value: 51.0,
        step: 0.6,
    },
];

fn iso_utc(day: CivilDate, hour: i64, minute: i64) -> String {
    format!("{day}T{hour:02}:{minute:02}:00Z")
}

fn round_digits(value: f64, digits: u8) -> f64 {
    let factor = 10f64.powi(i32::from(digits));
    (value * factor).round() / factor
}

struct PrintValues {
    actual: Option<f64>,
    forecast: Option<f64>,
    previous: Option<f64>,
    revised_previous: Option<f64>,
}

fn event_json(
    spec: &SeriesSpec,
    id: String,
    day: CivilDate,
    period: CivilDate,
    values: PrintValues,
) -> Value {
    json!({
        "id": id,
        "eventId": spec.event_id,
        "time": iso_utc(day, spec.hour_utc, spec.minute_utc),
        "period": format!("{period}T00:00:00Z"),
        "countryCode": spec.country,
        "currency": spec.currency,
        "name": spec.name,
        "importance": spec.importance,
        "type": spec.event_type,
        "sector": spec.sector,
        "unit": spec.unit,
        "multiplier": spec.multiplier,
        "digits": spec.digits,
        "actual": values.actual,
        "forecast": values.forecast,
        "previous": values.previous,
        "revisedPrevious": values.revised_previous,
        "revision": i32::from(values.revised_previous.is_some()),
        "timeMode": "exact",
    })
}

fn build_span(today: CivilDate, from: CivilDate, to: CivilDate) -> Vec<Value> {
    let mut rows = Vec::new();
    for spec in SERIES {
        let day = today.add_days(spec.day_offset);
        if day >= from && day <= to {
            rows.push(event_json(
                spec,
                format!("{}:{}", spec.event_id, day),
                day,
                day.previous_month().first_of_month(),
                PrintValues {
                    actual: spec.actual,
                    forecast: spec.forecast,
                    previous: spec.previous,
                    revised_previous: spec.revised_previous,
                },
            ));
        }
        // Also emit a prior-month print so past-30d horizon sweeps populate rows.
        let prev_day = day.add_days(-28);
        if prev_day >= from && prev_day <= to {
            let fcst = round_digits(spec.base_value, spec.digits);
            let act = round_digits(spec.base_value - spec.step, spec.digits);
            let prev = round_digits(spec.base_value + spec.step, spec.digits);
            rows.push(event_json(
                spec,
                format!("{}:{}", spec.event_id, prev_day),
                prev_day,
                prev_day.previous_month().first_of_month(),
                PrintValues {
                    actual: Some(act),
                    forecast: Some(fcst),
                    previous: Some(prev),
                    revised_previous: None,
                },
            ));
        }
    }
    rows
}

fn build_history(today: CivilDate, event_id: &str) -> Option<Vec<Value>> {
    let spec = SERIES.iter().find(|s| s.event_id == event_id)?;
    let anchor = today.add_days(spec.day_offset);
    let mut rows = Vec::with_capacity(12);
    // Current/upcoming occurrence first.
    rows.push(event_json(
        spec,
        format!("{}:{anchor}", spec.event_id),
        anchor,
        anchor.previous_month().first_of_month(),
        PrintValues {
            actual: spec.actual,
            forecast: spec.forecast,
            previous: spec.previous,
            revised_previous: spec.revised_previous,
        },
    ));
    // Eleven prior monthly prints.
    for index in 1..12_i64 {
        let day = anchor.add_days(-28 * index);
        let wave = match index % 3 {
            0 => 1.0,
            1 => -1.0,
            _ => 0.0,
        };
        let forecast = round_digits(
            spec.base_value + (index as f64 - 5.0) * 0.2 * spec.step,
            spec.digits,
        );
        let actual = round_digits(forecast + wave * spec.step, spec.digits);
        let previous = round_digits(forecast - spec.step * 0.5, spec.digits);
        rows.push(event_json(
            spec,
            format!("{}:{day}", spec.event_id),
            day,
            day.previous_month().first_of_month(),
            PrintValues {
                actual: Some(actual),
                forecast: Some(forecast),
                previous: Some(previous),
                revised_previous: None,
            },
        ));
    }
    Some(rows)
}

fn parse_query_dates(query: &str) -> Option<(CivilDate, CivilDate)> {
    let mut from = None;
    let mut to = None;
    for pair in query.split('&') {
        if let Some((key, value)) = pair.split_once('=') {
            if key == "from" {
                from = CivilDate::parse_iso(value);
            } else if key == "to" {
                to = CivilDate::parse_iso(value);
            }
        }
    }
    Some((from?, to?))
}

#[async_trait]
impl SourceTransport for MockEconomicCalendar {
    async fn get(&self, request: &FetchRequest<'_>) -> Fetched {
        let today = self.clock.now().date();
        let Some(rest) = request.url.strip_prefix(BIQUOTE.base_url) else {
            return Fetched::Rejected(404);
        };
        if let Some(query) = rest.strip_prefix('?') {
            let Some((from, to)) = parse_query_dates(query) else {
                return Fetched::Rejected(400);
            };
            let rows = build_span(today, from, to);
            let body = serde_json::to_vec(&rows).unwrap_or_default();
            return Fetched::Document {
                body,
                validators: Validators {
                    etag: Some(format!("W/\"mock-{today}-{from}-{to}\"")),
                    last_modified: None,
                },
            };
        }
        if let Some(event_id) = rest
            .strip_prefix('/')
            .and_then(|value| value.strip_suffix("/history"))
        {
            let Some(rows) = build_history(today, event_id) else {
                return Fetched::Rejected(404);
            };
            let body = serde_json::to_vec(&rows).unwrap_or_default();
            return Fetched::Document {
                body,
                validators: Validators::default(),
            };
        }
        let _ = Timestamp::from_unix_ms(0);
        let _ = Zone::Utc;
        Fetched::Rejected(404)
    }
}
