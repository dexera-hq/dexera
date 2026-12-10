//! Simulated central bank schedule pages, for offline development and the browser tests
//! (`MEETINGS=mock`).
//!
//! It answers the meeting runs as each bank's site would, in the shape `meetings::page` reads: the
//! ECB's definition list of two-day meetings every six weeks, and the BoJ's yearly tables of eight
//! meetings. The dates follow a fixed rule around now, so every run and isolate agrees. They are
//! made up.

use std::sync::Arc;

use async_trait::async_trait;

use crate::{
    clock::{CivilDate, Clock, Timestamp, Weekday},
    intelligence::{
        fetch::{FetchRequest, Fetched, SourceTransport, Validators},
        meetings::page::{BOJ, ECB},
    },
};

/// Answers the meeting runs.
pub struct MockPages {
    clock: Arc<dyn Clock>,
}

impl MockPages {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self { clock }
    }
}

/// A Thursday every six weeks from 2024-01-25, from two months back to a year ahead.
fn ecb_page(today: CivilDate) -> String {
    let anchor = CivilDate::new(2024, 1, 25);
    let first = today.add_days(-60);
    let mut day = anchor;
    while day < first {
        day = day.add_days(42);
    }
    let mut html = String::from("<main><div class=\"definition-list -zebra\"><dl>\n");
    while day <= today.add_days(365) {
        let before = day.add_days(-1);
        html.push_str(&format!(
            "<dt>{:02}/{:02}/{}</dt>\n<dd>Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 1)<br></dd>\n\
             <dt>{:02}/{:02}/{}</dt>\n<dd>Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 2), followed by press conference<br></dd>\n\
             <dt>{:02}/{:02}/{}</dt>\n<dd>Governing Council of the ECB: non-monetary policy meeting (virtual)<br></dd>\n",
            before.day, before.month, before.year, day.day, day.month, day.year,
            day.add_days(21).day, day.add_days(21).month, day.add_days(21).year,
        ));
        day = day.add_days(42);
    }
    html.push_str("</dl></div></main>");
    html
}

const BOJ_MONTHS: [i64; 8] = [1, 3, 4, 6, 7, 9, 10, 12];
const MONTH_WORDS: [&str; 12] = [
    "Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec.",
];

/// Eight meetings a year, on the third week's Thursday and Friday, this year and next.
fn boj_page(today: CivilDate) -> String {
    let mut html = String::new();
    for year in [today.year, today.year + 1] {
        html.push_str(&format!(
            "<h2 id=\"p{year}\">{year}</h2><div class=\"tbl-box\"><table><tbody>\n"
        ));
        for month in BOJ_MONTHS {
            let thursday = CivilDate::new(year, month, 15).next(Weekday::Thursday);
            let friday = thursday.add_days(1);
            let word = MONTH_WORDS[(month - 1) as usize];
            let outlook = if month % 3 == 1 {
                format!("{word} {} (Fri.)", friday.day)
            } else {
                "-".to_owned()
            };
            html.push_str(&format!(
                "<tr><td>{word} {} (Thurs.), {} (Fri.)</td><td>{outlook}</td></tr>\n",
                thursday.day, friday.day
            ));
        }
        html.push_str("</tbody></table></div>\n");
    }
    html
}

/// The page at `url` at `now`, or None for a page the banks do not have.
pub fn page(url: &str, now: Timestamp) -> Option<String> {
    let today = now.date();
    if url == ECB.page_url {
        Some(ecb_page(today))
    } else if url == BOJ.page_url {
        Some(boj_page(today))
    } else {
        None
    }
}

#[async_trait]
impl SourceTransport for MockPages {
    async fn get(&self, request: &FetchRequest<'_>) -> Fetched {
        let Some(body) = page(request.url, self.clock.now()) else {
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
    use crate::intelligence::meetings::page::{parse_boj, parse_ecb};

    #[test]
    fn the_simulated_pages_are_what_the_readers_read() {
        let now = Timestamp::from_unix_ms(1_796_700_000_000);
        let ecb = parse_ecb(&page(ECB.page_url, now).unwrap());
        assert_eq!(ecb.invalid, 0);
        assert!(ecb.meetings.len() >= 9);
        assert!(
            ecb.meetings
                .iter()
                .all(|m| m.day.weekday() == Weekday::Thursday)
        );
        let boj = parse_boj(&page(BOJ.page_url, now).unwrap());
        assert_eq!((boj.invalid, boj.meetings.len()), (0, 16));
        assert!(
            boj.meetings
                .iter()
                .all(|m| m.day.weekday() == Weekday::Friday)
        );
        assert_eq!(boj.meetings.iter().filter(|m| m.projections).count(), 8);
    }
}
