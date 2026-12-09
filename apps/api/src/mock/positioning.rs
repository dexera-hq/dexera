//! Simulated weekly positioning, for offline development and the browser tests
//! (`POSITIONING=mock`).
//!
//! It answers the positioning runs' requests as the CFTC's reporting API would: a JSON array of
//! rows for the family's markets after the requested date, oldest first, at most the requested
//! limit, up to the latest report that would be out. Every figure is a pure function of the market
//! and the week, so every run and isolate agrees. The numbers are made up.

use std::{f64::consts::TAU, sync::Arc};

use async_trait::async_trait;
use serde_json::{Map, Value, json};

use super::{seed, signed, value_noise};
use crate::{
    clock::{CivilDate, Clock, Timestamp},
    intelligence::{
        fetch::{FetchRequest, Fetched, SourceTransport, Validators},
        positioning::{
            CotMarket, expected_report,
            report::{self, ReportQuery, ReportSource},
        },
    },
};

/// Answers the positioning runs.
pub struct MockReports {
    clock: Arc<dyn Clock>,
}

impl MockReports {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self { clock }
    }
}

/// The long and short of a group in week `week` since 1970: a slow cycle around a market's own
/// level.
fn figures(market: CotMarket, group: usize, week: i64) -> [i64; 2] {
    let seed = seed(&format!("{}-{group}", market.as_str()));
    let base = 2_000.0 + 8_000.0 * (signed(seed, 0) + 1.0);
    let cycle = (week as f64 * TAU / 52.0 + signed(seed, 1) * 3.0).sin();
    let drift = value_noise(seed, week as f64 / 9.0);
    let lean = 0.35 * cycle + 0.25 * drift + 0.2 * signed(seed, 2);
    let long = base * (1.0 + lean);
    let short = base * (1.0 - lean);
    [long.round().max(0.0) as i64, short.round().max(0.0) as i64]
}

fn row(market: CotMarket, date: CivilDate) -> Value {
    let source = ReportSource::of(market.family());
    let week = date.days().div_euclid(7);
    let mut row = Map::new();
    row.insert(report::DATE.into(), json!(report::write_report_date(date)));
    row.insert(report::CODE.into(), json!(report::code(market)));
    let mut open_interest = 0;
    for (group, (long, short)) in source.columns().iter().enumerate() {
        let [l, s] = figures(market, group, week);
        open_interest += l.max(s);
        row.insert((*long).into(), json!(l.to_string()));
        row.insert((*short).into(), json!(s.to_string()));
    }
    row.insert(
        report::OPEN_INTEREST.into(),
        json!(open_interest.to_string()),
    );
    Value::Object(row)
}

/// The rows a request asks for, as a document: every Tuesday after its `since` up to the latest
/// report out at `now`.
pub fn document(url: &str, now: Timestamp) -> Option<String> {
    let (family, query) = ReportQuery::read(url)?;
    let limit = usize::try_from(query.limit).ok()?;
    let latest = expected_report(now);
    let mut date = query.since.add_days(1).next(crate::clock::Weekday::Tuesday);
    let mut rows = Vec::new();
    while date <= latest && rows.len() < limit {
        for market in CotMarket::ALL
            .iter()
            .filter(|market| market.family() == family)
            .take(limit - rows.len())
        {
            rows.push(row(*market, date));
        }
        date = date.add_days(7);
    }
    Some(Value::Array(rows).to_string())
}

#[async_trait]
impl SourceTransport for MockReports {
    async fn get(&self, request: &FetchRequest<'_>) -> Fetched {
        let Some(body) = document(request.url, self.clock.now()) else {
            return Fetched::Rejected(404);
        };
        if body.len() > request.max_bytes {
            return Fetched::Oversized;
        }
        Fetched::Document {
            body: body.into_bytes(),
            validators: Validators::default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::intelligence::positioning::{
        ReportFamily,
        report::{COMMODITIES, FINANCIAL},
    };

    #[test]
    fn the_simulated_reports_are_what_the_adapter_reads() {
        let now = Timestamp::from_unix_ms(1_796_700_000_000);
        let since = CivilDate::new(2026, 6, 1);
        let url = FINANCIAL.url(ReportQuery { since, limit: 40 });
        let parsed = FINANCIAL
            .parse(document(&url, now).unwrap().as_bytes())
            .unwrap();
        assert_eq!(parsed.invalid, 0);
        assert_eq!(parsed.rows.len(), 40);
        assert!(parsed.rows.iter().all(|row| row.report_date > since));
        let commodities = COMMODITIES.url(ReportQuery { since, limit: 100 });
        let parsed = COMMODITIES
            .parse(document(&commodities, now).unwrap().as_bytes())
            .unwrap();
        assert_eq!(parsed.invalid, 0);
        assert!(
            parsed
                .rows
                .iter()
                .all(|row| row.market.family() == ReportFamily::Commodities)
        );
        assert_eq!(
            parsed.rows.last().unwrap().report_date,
            expected_report(now)
        );
    }
}
