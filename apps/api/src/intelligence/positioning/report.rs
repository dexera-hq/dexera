//! The positioning adapter: the CFTC's Commitments of Traders reports, read from its public
//! reporting API (Socrata). US government data, in the public domain; Dexera keeps the figures and
//! never names the source on the page (ADR 0020).
//!
//! A run asks one report family's dataset for the rows of Dexera's markets after the latest report
//! stored, oldest first, at most `ROWS_PER_RUN`. Every field is checked as it is read: a row with a
//! market Dexera did not ask for, a date that is not a report day, or a figure that is not a whole
//! number in range is counted and left out, never stored.

use super::{CotMarket, ReportFamily, ReportRow};
use crate::{
    clock::{CivilDate, DAY, Timestamp},
    intelligence::{
        SourceId, SourceKind, StoredField,
        source::{Licence, SourceDescriptor},
    },
};

/// Report rows one run reads, at most. A first run starts `HISTORY_WEEKS` back and takes a few
/// days of runs to fill; after that a week brings one row per market.
pub const ROWS_PER_RUN: u32 = 100;
/// Largest document read: 100 rows of a dozen short fields are about 40 KB.
pub const MAX_BYTES: usize = 256 * 1024;
/// The largest figure believed: no market holds a billion contracts.
const MAX_FIGURE: i64 = 1_000_000_000;

/// What CFTC data lets Dexera keep: the published figures, as its own Intelligence.
const PUBLIC_FIGURES: Licence = Licence {
    stores: &[StoredField::Figures, StoredField::PublishedAt],
    rewriting: false,
    terms_url: "https://www.cftc.gov/WebPolicy/index.htm",
    note: "Commitments of Traders data is published by a US government agency and is in the public domain. Dexera keeps the weekly figures of the markets it shows and computes everything else from them.",
};

/// Where each family's rows come from and how its descriptor reads.
#[derive(Debug, Clone, Copy)]
pub struct ReportSource {
    pub source: SourceDescriptor,
    pub family: ReportFamily,
    /// The dataset's resource URL, without a query.
    pub dataset_url: &'static str,
}

pub const FINANCIAL: ReportSource = ReportSource {
    source: SourceDescriptor {
        id: SourceId::CftcFinancial,
        name: "CFTC Traders in Financial Futures",
        kind: SourceKind::Reports,
        home_url: "https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm",
        cadence: super::CADENCE,
        licence: PUBLIC_FIGURES,
    },
    family: ReportFamily::Financial,
    dataset_url: "https://publicreporting.cftc.gov/resource/gpe5-46if.json",
};

pub const COMMODITIES: ReportSource = ReportSource {
    source: SourceDescriptor {
        id: SourceId::CftcCommodities,
        name: "CFTC Disaggregated futures",
        kind: SourceKind::Reports,
        home_url: "https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm",
        cadence: super::CADENCE,
        licence: PUBLIC_FIGURES,
    },
    family: ReportFamily::Commodities,
    dataset_url: "https://publicreporting.cftc.gov/resource/72hh-3qpy.json",
};

impl ReportSource {
    pub const fn of(family: ReportFamily) -> &'static Self {
        match family {
            ReportFamily::Financial => &FINANCIAL,
            ReportFamily::Commodities => &COMMODITIES,
        }
    }

    /// The dataset's columns for each group's long and short positions, in the family's order.
    pub const fn columns(self) -> &'static [(&'static str, &'static str)] {
        match self.family {
            ReportFamily::Financial => &[
                ("dealer_positions_long_all", "dealer_positions_short_all"),
                ("asset_mgr_positions_long", "asset_mgr_positions_short"),
                ("lev_money_positions_long", "lev_money_positions_short"),
                ("other_rept_positions_long", "other_rept_positions_short"),
                ("nonrept_positions_long_all", "nonrept_positions_short_all"),
            ],
            ReportFamily::Commodities => &[
                ("prod_merc_positions_long", "prod_merc_positions_short"),
                ("swap_positions_long_all", "swap__positions_short_all"),
                ("m_money_positions_long_all", "m_money_positions_short_all"),
                ("other_rept_positions_long", "other_rept_positions_short"),
                ("nonrept_positions_long_all", "nonrept_positions_short_all"),
            ],
        }
    }

    /// The query for the rows after `since`, oldest first, at most `limit`.
    pub fn url(&self, since: CivilDate, limit: u32) -> String {
        let mut columns = vec![DATE, CODE, "open_interest_all"];
        for (long, short) in self.columns() {
            columns.push(long);
            columns.push(short);
        }
        let codes = CotMarket::ALL
            .iter()
            .filter(|market| market.family() == self.family)
            .map(|market| format!("'{}'", market.code()))
            .collect::<Vec<_>>()
            .join(",");
        let filter = format!(
            "{CODE} in({codes}) AND {DATE} > '{:04}-{:02}-{:02}'",
            since.year, since.month, since.day
        );
        format!(
            "{}?$select={}&$where={}&$order={}&$limit={limit}",
            self.dataset_url,
            encode(&columns.join(",")),
            encode(&filter),
            encode(&format!("{DATE},{CODE}")),
        )
    }

    /// Reads one document: the rows that passed, and how many were left out. None when it is
    /// not a JSON array of objects.
    pub fn parse(&self, document: &[u8]) -> Option<Parsed> {
        let rows: Vec<serde_json::Map<String, serde_json::Value>> =
            serde_json::from_slice(document).ok()?;
        let mut parsed = Parsed::default();
        for row in rows {
            match self.check(&row) {
                Some(row) if parsed.rows.iter().any(|known| known.key() == row.key()) => {
                    parsed.duplicates += 1;
                }
                Some(row) => parsed.rows.push(row),
                None => parsed.invalid += 1,
            }
        }
        parsed
            .rows
            .sort_by_key(|row| (row.report_date, row.market.index()));
        Some(parsed)
    }

    fn check(&self, row: &serde_json::Map<String, serde_json::Value>) -> Option<ReportRow> {
        let text = |name: &str| row.get(name)?.as_str();
        let market = CotMarket::from_code(text(CODE)?.trim())?;
        if market.family() != self.family {
            return None;
        }
        let report_date = report_date(text(DATE)?)?;
        let figure = |name: &str| -> Option<i64> {
            let value: i64 = text(name)?.trim().parse().ok()?;
            (0..=MAX_FIGURE).contains(&value).then_some(value)
        };
        let open_interest = figure("open_interest_all")?;
        let mut positions = Vec::with_capacity(5);
        for (long, short) in self.columns() {
            positions.push([figure(long)?, figure(short)?]);
        }
        Some(ReportRow {
            market,
            report_date,
            open_interest,
            positions,
        })
    }
}

const DATE: &str = "report_date_as_yyyy_mm_dd";
const CODE: &str = "cftc_contract_market_code";

/// A report day, `YYYY-MM-DDT00:00:00.000`, as the UTC midnight it names. Reports are as of a
/// Tuesday, but a holiday moves some, so any weekday is read.
pub fn report_date(value: &str) -> Option<Timestamp> {
    let date = value.strip_suffix("T00:00:00.000")?;
    let mut parts = date.split('-');
    let mut part = |digits: usize| -> Option<i64> {
        let part = parts.next()?;
        (part.len() == digits && part.bytes().all(|byte| byte.is_ascii_digit()))
            .then(|| part.parse().ok())
            .flatten()
    };
    let (year, month, day) = (part(4)?, part(2)?, part(2)?);
    if parts.next().is_some() || !(2000..=2100).contains(&year) || !(1..=12).contains(&month) {
        return None;
    }
    let civil = CivilDate { year, month, day };
    let days = civil.days();
    // A day past the month's end would roll over; it is not a date.
    if CivilDate::from_days(days) != civil || civil.weekday() > 4 {
        return None;
    }
    Some(Timestamp::from_unix_ms(days * DAY.as_millis() as i64))
}

/// The date `since` is written back as, the day it names.
pub fn civil(at: Timestamp) -> CivilDate {
    CivilDate::from_days(at.day())
}

/// Percent-encodes a query value: letters, digits and `-_.` stay.
fn encode(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len() * 2);
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.') {
            encoded.push(char::from(byte));
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

/// The date after which a request asks for rows, read back from its URL: what the simulated
/// reports (`mock::positioning`) answer.
pub fn since_of(url: &str) -> Option<CivilDate> {
    let marker = "%3E%20%27";
    let start = url.find(marker)? + marker.len();
    let date = url.get(start..start + 10)?;
    let at = report_date(&format!("{date}T00:00:00.000")).or_else(|| weekend_date(date))?;
    Some(civil(at))
}

/// `since` may be any day; `report_date` only reads weekdays.
fn weekend_date(date: &str) -> Option<Timestamp> {
    let mut parts = date.split('-').map(|part| part.parse::<i64>().ok());
    let civil = CivilDate {
        year: parts.next()??,
        month: parts.next()??,
        day: parts.next()??,
    };
    Some(Timestamp::from_unix_ms(
        civil.days() * DAY.as_millis() as i64,
    ))
}

/// A document's rows and what was left out.
#[derive(Debug, Default)]
pub struct Parsed {
    pub rows: Vec<ReportRow>,
    pub invalid: usize,
    pub duplicates: usize,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(code: &str, date: &str, figure: &str) -> String {
        format!(
            r#"{{"report_date_as_yyyy_mm_dd":"{date}","cftc_contract_market_code":"{code}","open_interest_all":"16424","dealer_positions_long_all":"4762","dealer_positions_short_all":"3570","asset_mgr_positions_long":"3745","asset_mgr_positions_short":"2782","lev_money_positions_long":"{figure}","lev_money_positions_short":"6079","other_rept_positions_long":"14","other_rept_positions_short":"1100","nonrept_positions_long_all":"1007","nonrept_positions_short_all":"1208"}}"#
        )
    }

    #[test]
    fn rows_are_read_strictly() {
        let good = row("133741", "2026-12-01T00:00:00.000", "5211");
        let document = format!(
            "[{good},{good},{},{},{},{},{}]",
            row("133741", "2026-12-06T00:00:00.000", "1"),
            row("088691", "2026-12-01T00:00:00.000", "1"),
            row("999999", "2026-12-01T00:00:00.000", "1"),
            row("146021", "2026-12-01T00:00:00.000", "-3"),
            row("146021", "2026-02-30T00:00:00.000", "3"),
        );
        let parsed = FINANCIAL.parse(document.as_bytes()).unwrap();
        assert_eq!(parsed.rows.len(), 1);
        assert_eq!((parsed.invalid, parsed.duplicates), (5, 1));
        let first = &parsed.rows[0];
        assert_eq!(first.market, CotMarket::Bitcoin);
        assert_eq!(first.positions[2], [5211, 6079]);
        assert_eq!(first.open_interest, 16_424);
        assert!(FINANCIAL.parse(b"{\"error\":true}").is_none());
        assert!(FINANCIAL.parse(b"<html>").is_none());
    }

    #[test]
    fn the_query_names_the_family_and_reads_back() {
        let url = FINANCIAL.url(
            CivilDate {
                year: 2026,
                month: 11,
                day: 24,
            },
            ROWS_PER_RUN,
        );
        assert!(
            url.starts_with("https://publicreporting.cftc.gov/resource/gpe5-46if.json?$select=")
        );
        assert!(url.contains("%2713874%2B%27"), "{url}");
        assert!(!url.contains("088691"));
        assert!(url.ends_with("&$limit=100"));
        assert_eq!(
            since_of(&url),
            Some(CivilDate {
                year: 2026,
                month: 11,
                day: 24
            })
        );
        assert!(
            COMMODITIES
                .url(civil(Timestamp::from_unix_ms(0)), 5)
                .contains("088691")
        );
    }
}
