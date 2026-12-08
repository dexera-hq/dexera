//! A strict, bounded RSS 2.0 reader for untrusted feeds.
//!
//! It reads `<rss><channel><item>` and the fields Dexera uses, and nothing else. A document type
//! declaration refuses the feed (no entity of the feed's own is ever expanded), as do unknown
//! entities, mismatched tags, text that is not UTF-8 and a root other than `rss`. Every field is
//! capped while it is read, and reading stops after `MAX_ITEMS`, so a large or hostile feed costs
//! a bounded amount of CPU. Values come back as plain text; the description is HTML, which the
//! caller only turns into words for classification (`plain_text`) and never stores.

use quick_xml::{events::Event, reader::Reader};

use super::source::MAX_URL_BYTES;
use crate::clock::{CivilDate, MONTHS, Timestamp, WEEKDAYS};

/// Items read from one feed. investingLive's feeds hold 25.
pub const MAX_ITEMS: usize = 60;
/// Bytes kept of each field; the rest is dropped while it is read.
const TITLE_BYTES: usize = 1_024;
/// One byte past the longest link a source keeps, so a longer one is refused rather than cut.
const LINK_BYTES: usize = MAX_URL_BYTES + 1;
const SHORT_BYTES: usize = 200;
/// Bytes of the description kept for classification: the opening of the story says what it is
/// about, and words past it cost CPU without changing the outcome much.
pub const DESCRIPTION_BYTES: usize = 12 * 1024;
/// How deep elements may nest inside an item.
const MAX_DEPTH: usize = 16;

/// One `<item>` as the feed wrote it, every field capped. Nothing here is checked yet.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RawItem {
    pub title: String,
    pub link: String,
    pub guid: String,
    pub pub_date: String,
    /// The first `dc:creator` or `author`.
    pub author: String,
    /// The first `category`: the publisher's section.
    pub section: String,
    /// HTML, for classification only.
    pub description: String,
    /// Some field was longer than its cap.
    pub truncated: bool,
}

/// What a feed's items are.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RawFeed {
    pub items: Vec<RawItem>,
    /// More items followed `MAX_ITEMS` and were not read.
    pub more: bool,
}

/// Why a feed was refused as a whole.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FeedError {
    Malformed,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Field {
    Title,
    Link,
    Guid,
    PubDate,
    Author,
    Section,
    Description,
}

impl Field {
    fn of(name: &[u8]) -> Option<Self> {
        Some(match name {
            b"title" => Self::Title,
            b"link" => Self::Link,
            b"guid" => Self::Guid,
            b"pubDate" => Self::PubDate,
            b"dc:creator" | b"author" => Self::Author,
            b"category" => Self::Section,
            b"description" => Self::Description,
            _ => return None,
        })
    }

    const fn cap(self) -> usize {
        match self {
            Self::Title => TITLE_BYTES,
            Self::Link | Self::Guid => LINK_BYTES,
            Self::PubDate | Self::Author | Self::Section => SHORT_BYTES,
            Self::Description => DESCRIPTION_BYTES,
        }
    }
}

impl RawItem {
    fn slot(&mut self, field: Field) -> &mut String {
        match field {
            Field::Title => &mut self.title,
            Field::Link => &mut self.link,
            Field::Guid => &mut self.guid,
            Field::PubDate => &mut self.pub_date,
            Field::Author => &mut self.author,
            Field::Section => &mut self.section,
            Field::Description => &mut self.description,
        }
    }

    /// Appends `text` to `field` within its cap, on a character boundary.
    fn push(&mut self, field: Field, text: &str) {
        let cap = field.cap();
        let slot = self.slot(field);
        let room = cap.saturating_sub(slot.len());
        if text.len() <= room {
            slot.push_str(text);
            return;
        }
        let mut end = room;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        slot.push_str(&text[..end]);
        self.truncated = true;
    }
}

/// The five entities XML predefines; any other is refused.
fn predefined(name: &str) -> Option<char> {
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        _ => return None,
    })
}

/// Reads `xml` as RSS 2.0.
pub fn parse(xml: &str) -> Result<RawFeed, FeedError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut feed = RawFeed::default();
    // Elements open above the cursor, by name.
    let mut path: Vec<Vec<u8>> = Vec::new();
    let mut item: Option<RawItem> = None;
    // The field being read, and how deep inside the item it was opened.
    let mut field: Option<(Field, usize)> = None;
    let mut seen_root = false;
    loop {
        let event = reader.read_event().map_err(|_| FeedError::Malformed)?;
        match event {
            Event::Start(tag) => {
                let name = tag.name().as_ref().as_bytes().to_vec();
                if path.is_empty() {
                    if seen_root || name != b"rss" {
                        return Err(FeedError::Malformed);
                    }
                    seen_root = true;
                }
                if path.len() > MAX_DEPTH + 3 {
                    return Err(FeedError::Malformed);
                }
                let in_channel = path.len() == 2 && path[0] == b"rss" && path[1] == b"channel";
                if in_channel && name == b"item" {
                    if feed.items.len() == MAX_ITEMS {
                        feed.more = true;
                        break;
                    }
                    item = Some(RawItem::default());
                } else if let Some(current) = &item
                    && field.is_none()
                    && path.len() == 3
                    && let Some(found) = Field::of(&name)
                {
                    // Repeated fields keep their first value.
                    let first = match found {
                        Field::Author | Field::Section => current_is_empty(current, found),
                        _ => true,
                    };
                    if first {
                        field = Some((found, path.len() + 1));
                    }
                }
                path.push(name);
            }
            Event::End(_) => {
                let depth = path.len();
                path.pop();
                if field.is_some_and(|(_, at)| at == depth) {
                    field = None;
                }
                if depth == 3
                    && let Some(done) = item.take()
                {
                    feed.items.push(done);
                }
            }
            Event::Empty(tag) => {
                if path.is_empty() {
                    return Err(FeedError::Malformed);
                }
                let _ = tag;
            }
            Event::Text(text) => {
                if let (Some(current), Some((name, _))) = (item.as_mut(), field) {
                    current.push(name, &text.xml10_content());
                }
            }
            Event::CData(text) => {
                if let (Some(current), Some((name, _))) = (item.as_mut(), field) {
                    let content = text.into_inner();
                    current.push(name, &content);
                }
            }
            Event::GeneralRef(reference) => {
                let resolved = match reference.resolve_char_ref() {
                    Ok(Some(character)) => character,
                    Ok(None) => predefined(&reference.into_inner()).ok_or(FeedError::Malformed)?,
                    Err(_) => return Err(FeedError::Malformed),
                };
                if let (Some(current), Some((name, _))) = (item.as_mut(), field) {
                    let mut buffer = [0; 4];
                    current.push(name, resolved.encode_utf8(&mut buffer));
                }
            }
            // A feed has no reason to declare its own entities or document type.
            Event::DocType(_) => return Err(FeedError::Malformed),
            Event::Comment(_) | Event::Decl(_) | Event::PI(_) => {}
            Event::Eof => {
                if !path.is_empty() || !seen_root {
                    return Err(FeedError::Malformed);
                }
                break;
            }
        }
    }
    Ok(feed)
}

fn current_is_empty(item: &RawItem, field: Field) -> bool {
    match field {
        Field::Author => item.author.is_empty(),
        Field::Section => item.section.is_empty(),
        _ => true,
    }
}

/// The words of an HTML fragment, for classification: tags dropped, the common entities
/// decoded, whitespace collapsed, at most `max_bytes`. Never shown or stored.
pub fn plain_text(html: &str, max_bytes: usize) -> String {
    let mut out = String::with_capacity(html.len().min(max_bytes));
    let mut chars = html.chars().peekable();
    let mut space = false;
    let push = |out: &mut String, space: &mut bool, character: char| {
        if character.is_whitespace() || character.is_control() {
            *space = !out.is_empty();
            return;
        }
        if *space {
            out.push(' ');
            *space = false;
        }
        out.push(character);
    };
    while let Some(character) = chars.next() {
        if out.len() >= max_bytes {
            break;
        }
        match character {
            '<' => {
                // A tag separates words.
                for inner in chars.by_ref() {
                    if inner == '>' {
                        break;
                    }
                }
                space = !out.is_empty();
            }
            '&' => {
                let mut name = String::new();
                while let Some(&next) = chars.peek() {
                    if next == ';'
                        || name.len() > 8
                        || !(next.is_ascii_alphanumeric() || next == '#')
                    {
                        break;
                    }
                    name.push(next);
                    chars.next();
                }
                if chars.peek() == Some(&';') {
                    chars.next();
                }
                let decoded = match name.as_str() {
                    "amp" => Some('&'),
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "quot" => Some('"'),
                    "apos" | "#39" | "rsquo" | "lsquo" => Some('\''),
                    "nbsp" => Some(' '),
                    "ldquo" | "rdquo" => Some('"'),
                    "ndash" | "mdash" => Some('-'),
                    _ => name
                        .strip_prefix('#')
                        .and_then(|number| match number.strip_prefix(['x', 'X']) {
                            Some(hex) => u32::from_str_radix(hex, 16).ok(),
                            None => number.parse().ok(),
                        })
                        .and_then(char::from_u32),
                };
                push(&mut out, &mut space, decoded.unwrap_or(' '));
            }
            other => push(&mut out, &mut space, other),
        }
    }
    out
}

/// Reads an RFC 822 date as feeds write it, such as `Mon, 07 Dec 2026 03:37:31 GMT` or
/// `... +0100`. The day name is ignored and the seconds are optional.
pub fn parse_date(value: &str) -> Option<Timestamp> {
    let value = value.trim();
    let value = value.split_once(',').map_or(value, |(_, rest)| rest).trim();
    let mut parts = value.split_whitespace();
    let day: i64 = parts.next()?.parse().ok()?;
    let month = parts.next()?;
    let month = MONTHS.iter().position(|name| {
        month
            .get(..3)
            .is_some_and(|start| start.eq_ignore_ascii_case(name))
    })?;
    let year: i64 = parts.next()?.parse().ok()?;
    let mut clock = parts.next()?.split(':');
    let hour: i64 = clock.next()?.parse().ok()?;
    let minute: i64 = clock.next()?.parse().ok()?;
    let second: i64 = clock.next().map_or(Some(0), |s| s.parse().ok())?;
    let offset_minutes = match parts.next().unwrap_or("GMT") {
        "GMT" | "UT" | "UTC" | "Z" => 0,
        zone if zone.len() == 5 && (zone.starts_with('+') || zone.starts_with('-')) => {
            let hours: i64 = zone[1..3].parse().ok()?;
            let minutes: i64 = zone[3..5].parse().ok()?;
            let sign = if zone.starts_with('-') { -1 } else { 1 };
            sign * (hours * 60 + minutes)
        }
        _ => return None,
    };
    if !(1..=31).contains(&day)
        || !(1970..=9999).contains(&year)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return None;
    }
    let days = CivilDate {
        year,
        month: i64::try_from(month).ok()? + 1,
        day,
    }
    .days();
    let seconds = days * 86_400 + hour * 3_600 + minute * 60 + second - offset_minutes * 60;
    Some(Timestamp::from_unix_ms(seconds * 1_000))
}

/// `at` as an RFC 822 date in GMT, as feeds write it: what `parse_date` reads back.
pub fn format_date(at: Timestamp) -> String {
    let date = CivilDate::from_days(at.day());
    let seconds = at.time_of_day() / 1_000;
    format!(
        "{}, {:02} {} {} {:02}:{:02}:{:02} GMT",
        WEEKDAYS[date.weekday()],
        date.day,
        MONTHS[usize::try_from(date.month - 1).unwrap_or(0)],
        date.year,
        seconds / 3_600,
        seconds % 3_600 / 60,
        seconds % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(items: &str) -> String {
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
             <rss version=\"2.0\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><channel>\
             <title>Feed</title>{items}</channel></rss>"
        )
    }

    #[test]
    fn reads_items_and_their_fields() {
        let xml = feed(
            "<item><title><![CDATA[Fed holds rates & signals patience]]></title>\
             <pubDate>Mon, 07 Dec 2026 03:37:31 GMT</pubDate>\
             <dc:creator><![CDATA[A Writer]]></dc:creator><dc:creator>site</dc:creator>\
             <category><![CDATA[Central Banks]]></category><category>Other</category>\
             <guid isPermaLink=\"true\">https://example.com/a/</guid>\
             <link>https://example.com/a/</link>\
             <description><![CDATA[<p>Words &amp; more</p>]]></description></item>\
             <item><title>Second &amp; &#x41;</title><link>https://example.com/b</link></item>",
        );
        let parsed = parse(&xml).unwrap();
        assert_eq!(parsed.items.len(), 2);
        let first = &parsed.items[0];
        assert_eq!(first.title, "Fed holds rates & signals patience");
        assert_eq!(first.author, "A Writer");
        assert_eq!(first.section, "Central Banks");
        assert_eq!(first.guid, "https://example.com/a/");
        assert_eq!(first.pub_date, "Mon, 07 Dec 2026 03:37:31 GMT");
        assert_eq!(plain_text(&first.description, 100), "Words & more");
        assert_eq!(parsed.items[1].title, "Second & A");
        assert!(!parsed.more);
    }

    #[test]
    fn refuses_what_is_not_well_formed_rss() {
        for xml in [
            "",
            "not xml at all",
            "<feed><entry/></feed>",
            "<rss><channel><item><title>open",
            "<rss><channel><item><title>x</link></item></channel></rss>",
            "<!DOCTYPE rss [<!ENTITY a \"aaaa\">]><rss><channel></channel></rss>",
            "<rss><channel><item><title>&custom;</title></item></channel></rss>",
            "<rss><channel></channel></rss><rss></rss>",
        ] {
            assert_eq!(parse(xml), Err(FeedError::Malformed), "{xml}");
        }
    }

    #[test]
    fn caps_fields_and_items() {
        let long = "x".repeat(TITLE_BYTES * 3);
        let items: String = (0..MAX_ITEMS + 5)
            .map(|index| {
                format!("<item><title>{long}</title><link>https://e.com/{index}</link></item>")
            })
            .collect();
        let parsed = parse(&feed(&items)).unwrap();
        assert_eq!(parsed.items.len(), MAX_ITEMS);
        assert!(parsed.more);
        assert_eq!(parsed.items[0].title.len(), TITLE_BYTES);
        assert!(parsed.items[0].truncated);
    }

    #[test]
    fn caps_on_a_character_boundary() {
        let title = "é".repeat(TITLE_BYTES);
        let parsed = parse(&feed(&format!("<item><title>{title}</title></item>"))).unwrap();
        assert!(parsed.items[0].title.len() <= TITLE_BYTES);
        assert!(parsed.items[0].title.chars().all(|c| c == 'é'));
    }

    #[test]
    fn plain_text_drops_markup_and_stays_bounded() {
        let html = "<p dir=\"ltr\">Bitcoin&nbsp;rallies</p><script>alert(1)</script><ul><li>Fed&#39;s cut</li></ul>";
        assert_eq!(
            plain_text(html, 1_000),
            "Bitcoin rallies alert(1) Fed's cut"
        );
        assert!(plain_text(&"word ".repeat(10_000), 64).len() <= 70);
    }

    #[test]
    fn reads_and_writes_feed_dates() {
        assert_eq!(
            parse_date("Mon, 07 Dec 2026 03:37:31 GMT")
                .unwrap()
                .unix_ms(),
            1_796_614_651_000
        );
        assert_eq!(
            parse_date("Mon, 07 Dec 2026 04:37:31 +0100"),
            parse_date("Mon, 07 Dec 2026 03:37:31 GMT")
        );
        assert_eq!(
            parse_date("7 Dec 2026 03:37 GMT").unwrap().unix_ms() % 60_000,
            0
        );
        assert_eq!(
            parse_date("Mon, 07 DECEMBER 2026 03:37:31 GMT"),
            parse_date("Mon, 07 Dec 2026 03:37:31 GMT")
        );
        for bad in [
            "",
            "yesterday",
            "Mon, 32 Dec 2026 03:37:31 GMT",
            "Mon, 07 Foo 2026 03:37:31 GMT",
            "Mon, 07 Dec 2026 03:37:31 PST",
        ] {
            assert_eq!(parse_date(bad), None, "{bad}");
        }
        assert_eq!(
            format_date(Timestamp::from_unix_ms(1_796_614_651_000)),
            "Mon, 07 Dec 2026 03:37:31 GMT"
        );
        for ms in [0, 1_796_614_651_000, 951_782_400_000, 4_102_444_800_000] {
            let at = Timestamp::from_unix_ms(ms);
            assert_eq!(
                parse_date(&format_date(at)),
                Some(at),
                "{}",
                format_date(at)
            );
        }
    }
}
