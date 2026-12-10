//! The positioning adapter: the CFTC's Commitments of Traders reports, read from its public
//! reporting API (Socrata). US government data, in the public domain; Dexera keeps the figures and
//! never names the source on the page (ADR 0020).
//!
//! A run asks one report family's dataset for the rows of Dexera's markets after the latest report
//! stored, oldest first, at most `ROWS_PER_RUN`. Every field is checked as it is read: a row with a
//! market Dexera did not ask for, a date that is not a report day, or a figure that is not a whole
//! number in range is counted and left out, never stored.

use super::{CotMarket, GROUPS, Position, ReportFamily, ReportRow};
use crate::{
    clock::CivilDate,
    intelligence::{
        SourceId,
        source::{Licence, SourceDescriptor},
    },
};

/// Report rows one run reads, at most. A first run starts `KEPT_WEEKS` back and takes a few
/// runs to fill (five, within `MAX_ROWS_PER_DAY`); after that a week brings one row per market.
/// A hundred kept a run near the free plan's 10 ms; Workers Paid allows more (ADR 0022).
pub const ROWS_PER_RUN: u32 = 300;
/// Largest document read: 300 rows of a dozen short fields are about 120 KB.
pub const MAX_BYTES: usize = 256 * 1024;
/// The largest figure believed: no market holds a billion contracts.
const MAX_FIGURE: i64 = 1_000_000_000;

/// What CFTC data lets Dexera keep: the published figures, as its own Intelligence.
const PUBLIC_FIGURES: Licence = Licence {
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
        home_url: "https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm",
        licence: PUBLIC_FIGURES,
    },
    family: ReportFamily::Financial,
    dataset_url: "https://publicreporting.cftc.gov/resource/gpe5-46if.json",
};

pub const COMMODITIES: ReportSource = ReportSource {
    source: SourceDescriptor {
        id: SourceId::CftcCommodities,
        name: "CFTC Disaggregated futures",
        home_url: "https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm",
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
    pub const fn columns(self) -> &'static [(&'static str, &'static str); GROUPS] {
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

    /// The request for `query`'s rows, oldest first.
    pub fn url(&self, query: ReportQuery) -> String {
        let mut columns = vec![DATE, CODE, OPEN_INTEREST];
        for (long, short) in self.columns() {
            columns.push(long);
            columns.push(short);
        }
        let codes = CotMarket::ALL
            .iter()
            .filter(|market| market.family() == self.family)
            .map(|market| format!("'{}'", code(*market)))
            .collect::<Vec<_>>()
            .join(",");
        let filter = format!("{CODE} in({codes}) AND {DATE} > '{}'", query.since);
        format!(
            "{}?$select={}&$where={}&$order={}&$limit={}",
            self.dataset_url,
            encode(&columns.join(",")),
            encode(&filter),
            encode(&format!("{DATE},{CODE}")),
            query.limit,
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
        let market = from_code(text(CODE)?.trim())?;
        if market.family() != self.family {
            return None;
        }
        let report_date = report_date(text(DATE)?)?;
        let figure = |name: &str| -> Option<i64> {
            let value: i64 = text(name)?.trim().parse().ok()?;
            (0..=MAX_FIGURE).contains(&value).then_some(value)
        };
        let open_interest = figure(OPEN_INTEREST)?;
        let mut positions = [Position::default(); GROUPS];
        for (position, (long, short)) in positions.iter_mut().zip(self.columns()) {
            *position = Position {
                long: figure(long)?,
                short: figure(short)?,
            };
        }
        Some(ReportRow {
            market,
            report_date,
            open_interest,
            positions,
        })
    }
}

pub(crate) const DATE: &str = "report_date_as_yyyy_mm_dd";
pub(crate) const CODE: &str = "cftc_contract_market_code";
pub(crate) const OPEN_INTEREST: &str = "open_interest_all";
/// What the dataset writes after a report's date.
const MIDNIGHT: &str = "T00:00:00.000";

/// The dataset's code of a market's contract.
pub(crate) const fn code(market: CotMarket) -> &'static str {
    match market {
        CotMarket::Bitcoin => "133741",
        CotMarket::Ether => "146021",
        CotMarket::Solana => "177741",
        CotMarket::Xrp => "176740",
        CotMarket::Gold => "088691",
        CotMarket::Silver => "084691",
        CotMarket::CrudeOil => "067651",
        CotMarket::Sp500 => "13874+",
        CotMarket::Nasdaq100 => "20974+",
        CotMarket::DollarIndex => "098662",
        CotMarket::Treasury10y => "043602",
        CotMarket::Vix => "1170E1",
    }
}

fn from_code(code: &str) -> Option<CotMarket> {
    CotMarket::ALL
        .iter()
        .copied()
        .find(|market| self::code(*market) == code)
}

/// A report day as the dataset writes it, `YYYY-MM-DDT00:00:00.000`. Reports are as of a
/// Tuesday, but a holiday moves some, so any weekday in range is read.
pub fn report_date(value: &str) -> Option<CivilDate> {
    let date = CivilDate::parse_iso(value.strip_suffix(MIDNIGHT)?)?;
    ((2000..=2100).contains(&date.year) && !date.weekday().is_weekend()).then_some(date)
}

/// `date` as the dataset writes it: what `report_date` reads.
pub(crate) fn write_report_date(date: CivilDate) -> String {
    format!("{date}{MIDNIGHT}")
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

/// What one request asks for: the rows after `since`, at most `limit`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReportQuery {
    pub since: CivilDate,
    pub limit: u32,
}

impl ReportQuery {
    /// Reads a request `url` wrote back, for the simulated reports (`mock::positioning`): the
    /// family whose dataset it asks and its query.
    pub fn read(url: &str) -> Option<(ReportFamily, Self)> {
        let family = [FINANCIAL, COMMODITIES]
            .into_iter()
            .find(|source| url.starts_with(source.dataset_url))?
            .family;
        // `> '` encoded, then the date.
        let marker = "%3E%20%27";
        let start = url.find(marker)? + marker.len();
        let since = CivilDate::parse_iso(url.get(start..start + 10)?)?;
        let limit = url.rsplit("$limit=").next()?.parse().ok()?;
        Some((family, Self { since, limit }))
    }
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

    /// A financial row whose speculators hold `figure` long.
    fn row(code: &str, date: &str, figure: &str) -> String {
        let mut row = serde_json::Map::new();
        row.insert(DATE.into(), date.into());
        row.insert(CODE.into(), code.into());
        row.insert(OPEN_INTEREST.into(), "16424".into());
        for (index, (long, short)) in FINANCIAL.columns().iter().enumerate() {
            let long_figure = if index == 2 { figure } else { "4762" };
            row.insert((*long).into(), long_figure.into());
            row.insert((*short).into(), "3570".into());
        }
        serde_json::Value::Object(row).to_string()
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
        assert_eq!(
            first.positions[2],
            Position {
                long: 5211,
                short: 3570
            }
        );
        assert_eq!(first.open_interest, 16_424);
        assert!(FINANCIAL.parse(b"{\"error\":true}").is_none());
        assert!(FINANCIAL.parse(b"<html>").is_none());
    }

    #[test]
    fn the_query_names_the_family_and_reads_back() {
        let query = ReportQuery {
            since: CivilDate::new(2026, 11, 24),
            limit: ROWS_PER_RUN,
        };
        let url = FINANCIAL.url(query);
        assert!(
            url.starts_with("https://publicreporting.cftc.gov/resource/gpe5-46if.json?$select=")
        );
        assert!(url.contains("%2713874%2B%27"), "{url}");
        assert!(!url.contains("088691"));
        assert!(url.ends_with(&format!("&$limit={ROWS_PER_RUN}")));
        assert_eq!(
            ReportQuery::read(&url),
            Some((ReportFamily::Financial, query))
        );
        // A first run may start on a weekend.
        let weekend = ReportQuery {
            since: CivilDate::new(2026, 11, 28),
            limit: 5,
        };
        let commodities = COMMODITIES.url(weekend);
        assert!(commodities.contains("088691"));
        assert_eq!(
            ReportQuery::read(&commodities),
            Some((ReportFamily::Commodities, weekend))
        );
        assert_eq!(
            report_date(&write_report_date(CivilDate::new(2026, 12, 1))),
            Some(CivilDate::new(2026, 12, 1))
        );
    }
}
