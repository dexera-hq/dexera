//! The banks' schedule pages and how each is read. Both are HTML written by hand, so each reader
//! looks only for the few marks its page has used for years, checks every date it finds, and
//! counts what it cannot read rather than guessing. A page that yields no meeting is malformed.
//!
//! - ECB (read 2026-12-09): a definition list, one `<dt>` date (`DD/MM/YYYY`) and one `<dd>`
//!   description per entry. A rate decision is the "monetary policy meeting" entry that is not a
//!   meeting's first day ("Day 1") and not a "non-monetary policy meeting". Decisions are announced
//!   at 14:15 Frankfurt time. A first day the page forgets to mark is the day before another
//!   decision day, and is dropped. Staff projections come with the March, June, September and December
//!   meetings.
//! - BoJ (read 2026-12-09): a table per year after `<h2 id="pYYYY">`, whose rows start with the
//!   meeting's days (`Jan. 22 (Thurs.), 23 (Fri.)`, or `Apr. 30 (Thu.), May 1 (Fri.)` across a
//!   month). The decision comes on the last day, after the meeting ends, with no set time: the
//!   calendar shows about noon in Tokyo and says the time is approximate. A meeting whose second
//!   column is not "-" releases the Outlook Report, the bank's projections.

use super::{CentralBank, Meeting};
use crate::{
    clock::CivilDate,
    intelligence::{
        SourceId,
        source::{Licence, SourceDescriptor},
    },
};

/// Largest page read: both are about 100 KB.
pub const MAX_BYTES: usize = 512 * 1024;
/// Entries a page is read for at most.
const MAX_ENTRIES: usize = 400;

/// A bank's page: where it is, its descriptor and its reader.
#[derive(Debug, Clone, Copy)]
pub struct MeetingSource {
    pub source: SourceDescriptor,
    pub bank: CentralBank,
    pub page_url: &'static str,
    /// Reads the page: the meetings found and how many entries looked like one but did not read.
    pub parse: fn(&str) -> Parsed,
}

/// What a page held.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Parsed {
    pub meetings: Vec<Meeting>,
    pub invalid: usize,
}

const PUBLIC_DATES: &str = "Meeting dates the bank publishes a year ahead. Dexera keeps the decision days only and shows them as public facts, without credit, by the owner's decision of 2026-12-09.";

pub const ECB: MeetingSource = MeetingSource {
    source: SourceDescriptor {
        id: SourceId::Ecb,
        name: "ECB meeting calendar",
        home_url: "https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html",
        licence: Licence {
            terms_url: "https://www.ecb.europa.eu/services/disclaimer/html/index.en.html",
            note: PUBLIC_DATES,
        },
    },
    bank: CentralBank::Ecb,
    page_url: "https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html",
    parse: parse_ecb,
};

pub const BOJ: MeetingSource = MeetingSource {
    source: SourceDescriptor {
        id: SourceId::Boj,
        name: "BoJ meeting schedule",
        home_url: "https://www.boj.or.jp/en/mopo/mpmsche_minu/index.htm",
        licence: Licence {
            terms_url: "https://www.boj.or.jp/en/about/services/notice.htm",
            note: PUBLIC_DATES,
        },
    },
    bank: CentralBank::Boj,
    page_url: "https://www.boj.or.jp/en/mopo/mpmsche_minu/index.htm",
    parse: parse_boj,
};

/// Every bank read from a page.
pub const SOURCES: [&MeetingSource; 2] = [&ECB, &BOJ];

impl MeetingSource {
    pub fn of(bank: CentralBank) -> Option<&'static Self> {
        SOURCES.into_iter().find(|source| source.bank == bank)
    }
}

/// The text of `html` with its tags dropped, the few entities these pages use decoded and its
/// whitespace collapsed.
pub fn text_of(html: &str) -> String {
    let mut text = String::with_capacity(html.len());
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => {
                in_tag = true;
                text.push(' ');
            }
            '>' if in_tag => in_tag = false,
            _ if !in_tag => text.push(c),
            _ => {}
        }
    }
    let text = text
        .replace("&nbsp;", " ")
        .replace("&#160;", " ")
        .replace("&amp;", "&");
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The slices of `html` between each `open` (the tag's start, case as written) and the following
/// `close`, at most `MAX_ENTRIES`, each with where it starts.
fn elements<'a>(html: &'a str, open: &str, close: &str) -> Vec<(usize, &'a str)> {
    let mut found = Vec::new();
    let mut at = 0;
    while found.len() < MAX_ENTRIES {
        let Some(start) = html[at..].find(open).map(|offset| at + offset) else {
            break;
        };
        // The tag's own `>`, then its content.
        let Some(body) = html[start..].find('>').map(|offset| start + offset + 1) else {
            break;
        };
        let Some(end) = html[body..].find(close).map(|offset| body + offset) else {
            break;
        };
        found.push((start, &html[body..end]));
        at = end + close.len();
    }
    found
}

/// `DD/MM/YYYY`.
fn ecb_date(text: &str) -> Option<CivilDate> {
    let mut parts = text.trim().split('/');
    let day: i64 = parts.next()?.parse().ok()?;
    let month: i64 = parts.next()?.parse().ok()?;
    let year: i64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    valid(year, month, day)
}

/// A date that exists, in the years a schedule can cover.
fn valid(year: i64, month: i64, day: i64) -> Option<CivilDate> {
    if !(2000..=2100).contains(&year) || !(1..=12).contains(&month) || day < 1 {
        return None;
    }
    let date = CivilDate::new(year, month, day);
    (day <= date.last_of_month().day).then_some(date)
}

/// Reads the ECB's page.
pub fn parse_ecb(html: &str) -> Parsed {
    let mut parsed = Parsed::default();
    let terms = elements(html, "<dt", "</dt>");
    let descriptions = elements(html, "<dd", "</dd>");
    for (index, (start, term)) in terms.iter().enumerate() {
        // The description is the first after this term, before the next one.
        let next = terms.get(index + 1).map_or(usize::MAX, |(next, _)| *next);
        let Some((_, description)) = descriptions.iter().find(|(at, _)| at > start && *at < next)
        else {
            continue;
        };
        let description = text_of(description).to_ascii_lowercase();
        if !description.contains("monetary policy meeting")
            || description.contains("non-monetary")
            || description.contains("(day 1)")
        {
            continue;
        }
        let Some(day) = ecb_date(&text_of(term)) else {
            parsed.invalid += 1;
            continue;
        };
        parsed.meetings.push(Meeting {
            bank: CentralBank::Ecb,
            day,
            projections: day.month % 3 == 0,
        });
    }
    parsed.meetings.sort_by_key(|meeting| meeting.day);
    parsed.meetings.dedup_by_key(|meeting| meeting.day);
    // A first day the page forgot to mark: the decision comes the next day.
    let days: Vec<CivilDate> = parsed.meetings.iter().map(|meeting| meeting.day).collect();
    parsed
        .meetings
        .retain(|meeting| !days.contains(&meeting.day.add_days(1)));
    parsed
}

/// The month a word of a BoJ date names: "Jan.", "May", "June", "Sept." and so on.
fn boj_month(word: &str) -> Option<i64> {
    let word = word.trim_end_matches('.').to_ascii_lowercase();
    let months = [
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ];
    if word.len() < 3 {
        return None;
    }
    months
        .iter()
        .position(|month| word.starts_with(month))
        .map(|index| index as i64 + 1)
}

/// The days of a meeting cell, as `(month, day)` in order: the parentheses and brackets dropped,
/// a month named once carrying to the days after it.
fn boj_days(cell: &str) -> Option<Vec<(i64, i64)>> {
    let mut plain = String::new();
    let mut depth = 0usize;
    for c in cell.chars() {
        match c {
            '(' | '[' => depth += 1,
            ')' | ']' => depth = depth.saturating_sub(1),
            _ if depth == 0 => plain.push(c),
            _ => {}
        }
    }
    let mut month = None;
    let mut days = Vec::new();
    for part in plain.split(',') {
        let mut words = part.split_whitespace();
        let Some(first) = words.next() else {
            continue;
        };
        let day = match first.parse::<i64>() {
            Ok(day) => day,
            Err(_) => {
                month = Some(boj_month(first)?);
                words.next()?.parse().ok()?
            }
        };
        days.push((month?, day));
        // A trailing year ("Jan. 27 (Wed.), 2027") only appears in later columns.
    }
    (!days.is_empty()).then_some(days)
}

/// Reads the BoJ's page.
pub fn parse_boj(html: &str) -> Parsed {
    let mut parsed = Parsed::default();
    let headings = elements(html, "<h2 id=\"p", "</h2>");
    for (index, (start, heading)) in headings.iter().enumerate() {
        let Ok(year) = text_of(heading).parse::<i64>() else {
            continue;
        };
        let end = headings
            .get(index + 1)
            .map_or(html.len(), |(next, _)| *next);
        let section = &html[*start..end];
        let Some(body) = elements(section, "<tbody", "</tbody>").into_iter().next() else {
            continue;
        };
        for (_, row) in elements(body.1, "<tr", "</tr>") {
            let cells = elements(row, "<td", "</td>");
            let Some((_, first)) = cells.first() else {
                continue;
            };
            let Some(days) = boj_days(&text_of(first)) else {
                parsed.invalid += 1;
                continue;
            };
            let (first_month, _) = days[0];
            let (month, day) = days[days.len() - 1];
            // A meeting across the new year ends in the next.
            let year = if month < first_month { year + 1 } else { year };
            let Some(day) = valid(year, month, day) else {
                parsed.invalid += 1;
                continue;
            };
            let outlook = cells
                .get(1)
                .is_some_and(|(_, cell)| !matches!(text_of(cell).as_str(), "-" | ""));
            parsed.meetings.push(Meeting {
                bank: CentralBank::Boj,
                day,
                projections: outlook,
            });
        }
    }
    parsed.meetings.sort_by_key(|meeting| meeting.day);
    parsed.meetings.dedup_by_key(|meeting| meeting.day);
    parsed
}

#[cfg(test)]
mod tests {
    use super::*;

    const ECB_PAGE: &str = r#"<main><div class="definition-list -zebra"><dl>
<dt> 16/12/2026 </dt>
<dd> Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 1)<br> </dd>
<dt> 17/12/2026 </dt>
<dd> Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 2), followed by press conference<br> </dd>
<dt> 17/12/2026 </dt>
<dd> Press conference following the Governing Council meeting of the ECB in Frankfurt<br> </dd>
<dt> 24/02/2027 </dt>
<dd> Governing Council of the ECB: non-monetary policy meeting (virtual)<br> </dd>
<dt> 04/02/2027 </dt>
<dd> Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 2), followed by press conference </dd>
<dt> 11/10/2028 </dt>
<dd> Governing Council of the ECB: monetary policy meeting in Frankfurt<br> </dd>
<dt> 12/10/2028 </dt>
<dd> Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 2), followed by press conference<br> </dd>
<dt> 31/02/2027 </dt>
<dd> Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 2) </dd>
<dt> 25/11/2027 </dt>
<dd> General Council meeting of the ECB in Frankfurt<br> </dd>
</dl></div></main>"#;

    const BOJ_PAGE: &str = r#"<h2 id="p2026">2026</h2><div class="tbl-box"><table><thead><tr><th>Date of MPM</th></tr></thead>
<tbody>
<tr><td><a href="/k.pdf">Oct. 29 (Thurs.), 30 (Fri.) [PDF 172KB]</a></td><td><a href="/g.pdf">Oct. 30 (Fri.) [PDF 1,561KB]</a></td><td>Nov. 10</td></tr>
<tr><td>Dec. 17 (Thurs.), 18 (Fri.)</td><td>-</td><td>Dec. 28 (Mon.)</td><td>Jan. 27 (Wed.), 2027</td></tr>
</tbody></table></div>
<h2 id="p2027">2027</h2><div class="tbl-box"><table><tbody>
<tr>
  <td>Mar. 17
  (Wed.), 18 (Thurs.)</td>
  <td>-</td>
 </tr>
<tr><td>Apr. 30 (Fri.), May 1 (Sat.)</td><td>May 1 (Sat.)</td></tr>
<tr><td>To be announced</td><td>-</td></tr>
</tbody></table></div><h2 id="p01"><a href="/past.htm">Past Monetary Policy Meetings</a></h2>"#;

    #[test]
    fn the_ecb_page_gives_decision_days() {
        let parsed = parse_ecb(ECB_PAGE);
        let days: Vec<_> = parsed.meetings.iter().map(|m| m.day).collect();
        assert_eq!(
            days,
            [
                CivilDate::new(2026, 12, 17),
                CivilDate::new(2027, 2, 4),
                CivilDate::new(2028, 10, 12)
            ],
            "an unmarked first day is dropped"
        );
        assert!(
            parsed.meetings[0].projections,
            "December brings projections"
        );
        assert!(!parsed.meetings[1].projections);
        assert_eq!(parsed.invalid, 1, "the 31st of February is not a day");
    }

    #[test]
    fn the_boj_page_gives_decision_days_across_months() {
        let parsed = parse_boj(BOJ_PAGE);
        let days: Vec<_> = parsed
            .meetings
            .iter()
            .map(|m| (m.day, m.projections))
            .collect();
        assert_eq!(
            days,
            [
                (CivilDate::new(2026, 10, 30), true),
                (CivilDate::new(2026, 12, 18), false),
                (CivilDate::new(2027, 3, 18), false),
                (CivilDate::new(2027, 5, 1), true),
            ]
        );
        assert_eq!(parsed.invalid, 1, "to be announced");
    }

    #[test]
    fn pages_without_the_marks_have_no_meetings() {
        for page in [
            "",
            "<html><body>Maintenance</body></html>",
            "<dt>17/12/2026",
        ] {
            assert!(parse_ecb(page).meetings.is_empty());
            assert!(parse_boj(page).meetings.is_empty());
        }
        assert_eq!(
            text_of("<a href=\"x\">Jan.&nbsp;22</a>\n (Thurs.)"),
            "Jan. 22 (Thurs.)"
        );
    }
}
