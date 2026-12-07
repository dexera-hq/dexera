//! Sources: where items come from, what their licence lets Dexera keep, and how their documents
//! become checked items. A source is an adapter: its descriptor (feeds, cadence, licence, the
//! hosts its links may point to) and `parse`, which turns one fetched document into `SourceItem`s.
//! Everything after that (dedup, classification, rewriting, impact, storage) is shared, so a new
//! source is a new adapter (ADR 0019).

use std::time::Duration;

use sha2::{Digest, Sha256};

use super::{
    ArticleId, NewsCategory, NewsSourceId, SourceKind, StoredField,
    rss::{self, FeedError, RawItem},
};
use crate::clock::{Timestamp, days};

/// Items published further back are not stored: the feed only shows them because it is slow.
pub const MAX_AGE: Duration = days(30);
/// Clocks differ; a date slightly ahead is kept as now.
const FUTURE_TOLERANCE: Duration = Duration::from_secs(10 * 60);
/// Characters of a byline kept.
const AUTHOR_CHARS: usize = 80;
/// Bytes of a link kept; longer ones refuse the item.
pub const MAX_URL_BYTES: usize = 2_048;

/// What Dexera may keep and show of a source, and why.
#[derive(Debug, Clone, Copy)]
pub struct Licence {
    /// Kept and shown. Never the article's text unless listed.
    pub stores: &'static [StoredField],
    /// Whether a model may rewrite the source's text. Needs the publisher's written consent.
    pub rewriting: bool,
    pub terms_url: &'static str,
    /// What the terms say and what Dexera does about it, for people.
    pub note: &'static str,
}

/// A source as Dexera knows it.
#[derive(Debug, Clone, Copy)]
pub struct SourceDescriptor {
    pub id: NewsSourceId,
    pub name: &'static str,
    pub kind: SourceKind,
    pub home_url: &'static str,
    /// The document fetched on each run.
    pub feed_url: &'static str,
    /// How often its runs are scheduled (`worker_entry`'s cron).
    pub cadence: Duration,
    /// Links must point to one of these hosts, over https.
    pub hosts: &'static [&'static str],
    /// Largest document read; a larger one is refused before it is parsed.
    pub max_bytes: usize,
    pub licence: Licence,
}

/// The source's sections Dexera does not ingest: they are not news.
const SKIPPED_SECTIONS: [&str; 1] = ["education"];

/// The investingLive feed of every story (formerly ForexLive). Its terms of use reserve all
/// content and forbid copying or republishing it without written consent; the feed is offered
/// for reading. Dexera keeps the headline, link, time, byline and section, which identify the
/// story and send people to it, and derives everything else itself (ADR 0019).
pub const INVESTINGLIVE: SourceDescriptor = SourceDescriptor {
    id: NewsSourceId::Investinglive,
    name: "investingLive",
    kind: SourceKind::Rss,
    home_url: "https://investinglive.com/",
    feed_url: "https://investinglive.com/feed/",
    cadence: Duration::from_secs(5 * 60),
    hosts: &["investinglive.com"],
    max_bytes: 1024 * 1024,
    licence: Licence {
        stores: &[
            StoredField::Headline,
            StoredField::Link,
            StoredField::PublishedAt,
            StoredField::Byline,
            StoredField::Section,
        ],
        rewriting: false,
        terms_url: "https://investinglive.com/terms-of-use/",
        note: "investingLive reserves its content and asks for written consent to copy or republish it. Dexera keeps the headline, link, time, byline and section, links every story to its page, and writes its own summary and impact from them. The story's text is read once to classify it and is never stored or shown.",
    },
};

/// The offline stand-in for local development and tests (`mock::news`). Its stories are made up
/// and link to a reserved domain.
pub const SIMULATED: SourceDescriptor = SourceDescriptor {
    id: NewsSourceId::Simulated,
    name: "Simulated wire",
    kind: SourceKind::Rss,
    home_url: "https://news.example.com/",
    feed_url: "https://news.example.com/feed/",
    cadence: Duration::from_secs(5 * 60),
    hosts: &["news.example.com"],
    max_bytes: 1024 * 1024,
    licence: Licence {
        stores: &[
            StoredField::Headline,
            StoredField::Link,
            StoredField::PublishedAt,
            StoredField::Byline,
            StoredField::Section,
        ],
        rewriting: false,
        terms_url: "https://news.example.com/terms/",
        note: "Made-up stories for local development and tests. They follow the same rules as a real source.",
    },
};

impl SourceDescriptor {
    pub const fn of(id: NewsSourceId) -> &'static Self {
        match id {
            NewsSourceId::Investinglive => &INVESTINGLIVE,
            NewsSourceId::Simulated => &SIMULATED,
        }
    }

    /// Whether `url` is an https link to one of the source's hosts, bounded and plain.
    fn allows(&self, url: &str) -> bool {
        let Some(rest) = url.strip_prefix("https://") else {
            return false;
        };
        let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
        url.len() <= MAX_URL_BYTES
            && !url
                .chars()
                .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '<' | '>' | '\\'))
            && self.hosts.iter().any(|allowed| {
                host == *allowed
                    || host
                        .strip_suffix(allowed)
                        .is_some_and(|sub| sub.ends_with('.') && sub.len() > 1)
            })
    }
}

/// One item that passed the source's checks, before anything Dexera derives.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceItem {
    pub id: ArticleId,
    pub url: String,
    pub title: String,
    pub author: Option<String>,
    /// The source's own section, as a category, when it maps to one.
    pub section: Option<NewsCategory>,
    /// The section's words, for classification.
    pub section_text: String,
    pub published_at: Timestamp,
    /// HTML, for classification only. Never stored, logged or shown.
    pub body: String,
}

/// Why an item was left out.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Skip {
    /// No title, a link that is not the source's, or a date that cannot be read.
    Invalid,
    /// Published before `MAX_AGE`.
    Stale,
    /// A section that is not news.
    Excluded,
}

/// The source's section, as a category.
fn section(name: &str) -> Option<NewsCategory> {
    let name = name.trim().to_ascii_lowercase();
    Some(match name.as_str() {
        "central banks" => NewsCategory::CentralBanks,
        "cryptocurrency" | "crypto" => NewsCategory::Crypto,
        "commodities" => NewsCategory::Commodities,
        "stocks" | "stock market update" => NewsCategory::Equities,
        "forex" | "forex orders" => NewsCategory::Forex,
        "technical analysis" => NewsCategory::Technical,
        "economic data" | "economy" => NewsCategory::Macro,
        _ => return None,
    })
}

/// The id of an item: the source and its guid (or link), hashed, so the same story fetched twice
/// is stored once.
pub fn article_id(source: NewsSourceId, key: &str) -> ArticleId {
    let canonical = key.trim().trim_end_matches('/');
    let digest = Sha256::digest(format!("{}\n{canonical}", source.label()).as_bytes());
    ArticleId::from_digest(&digest[..16])
}

/// Day names and months of an RFC 822 date, as feeds write them.
const MONTHS: [&str; 12] = [
    "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
];

/// Reads an RFC 822 date such as `Mon, 07 Dec 2026 03:37:31 GMT` or `... +0100`.
pub fn rfc822(value: &str) -> Option<Timestamp> {
    let value = value.trim();
    let value = value.split_once(',').map_or(value, |(_, rest)| rest).trim();
    let mut parts = value.split_whitespace();
    let day: i64 = parts.next()?.parse().ok()?;
    let month = parts.next()?.to_ascii_lowercase();
    let month = i64::try_from(MONTHS.iter().position(|name| month.starts_with(name))?).ok()? + 1;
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
    // Days from 1970-01-01 to the civil date (Howard Hinnant's algorithm).
    let (y, m) = if month <= 2 {
        (year - 1, month + 9)
    } else {
        (year, month - 3)
    };
    let era = y.div_euclid(400);
    let year_of_era = y - era * 400;
    let day_of_year = (153 * m + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    let days = era * 146_097 + day_of_era - 719_468;
    let seconds = days * 86_400 + hour * 3_600 + minute * 60 + second - offset_minutes * 60;
    Some(Timestamp::from_unix_ms(seconds * 1_000))
}

impl SourceDescriptor {
    /// Checks one raw item against the source's rules.
    pub fn check(&self, raw: RawItem, now: Timestamp) -> Result<SourceItem, Skip> {
        if SKIPPED_SECTIONS.contains(&raw.section.trim().to_ascii_lowercase().as_str()) {
            return Err(Skip::Excluded);
        }
        let url = raw.link.trim();
        if !self.allows(url) {
            return Err(Skip::Invalid);
        }
        let title = raw.title.trim();
        if title.is_empty() {
            return Err(Skip::Invalid);
        }
        let published = rfc822(&raw.pub_date).ok_or(Skip::Invalid)?;
        if published < now - MAX_AGE {
            return Err(Skip::Stale);
        }
        if published > now + FUTURE_TOLERANCE {
            return Err(Skip::Invalid);
        }
        let published = published.min(now);
        let key = if raw.guid.trim().is_empty() {
            url
        } else {
            raw.guid.trim()
        };
        let author = raw.author.trim();
        Ok(SourceItem {
            id: article_id(self.id, key),
            url: url.to_owned(),
            title: title.to_owned(),
            author: (!author.is_empty() && author.chars().all(|c| !c.is_control()))
                .then(|| author.chars().take(AUTHOR_CHARS).collect()),
            section: section(&raw.section),
            section_text: raw.section.trim().chars().take(60).collect(),
            published_at: published,
            body: raw.description,
        })
    }

    /// Reads one fetched document: the items that passed, and how many were left out.
    pub fn parse(&self, document: &str, now: Timestamp) -> Result<Parsed, FeedError> {
        let feed = rss::parse(document)?;
        let mut parsed = Parsed {
            more: feed.more,
            ..Parsed::default()
        };
        for raw in feed.items {
            parsed.truncated += usize::from(raw.truncated);
            match self.check(raw, now) {
                Ok(item) if parsed.items.iter().any(|known| known.id == item.id) => {
                    parsed.duplicates += 1;
                }
                Ok(item) => parsed.items.push(item),
                Err(Skip::Invalid) => parsed.invalid += 1,
                Err(Skip::Stale | Skip::Excluded) => parsed.skipped += 1,
            }
        }
        Ok(parsed)
    }
}

/// A document's items and what was left out.
#[derive(Debug, Default)]
pub struct Parsed {
    pub items: Vec<SourceItem>,
    pub invalid: usize,
    pub skipped: usize,
    pub duplicates: usize,
    pub truncated: usize,
    pub more: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: Timestamp = Timestamp::from_unix_ms(1_796_618_251_000); // 2026-12-07T04:37:31Z

    fn raw(link: &str, date: &str) -> RawItem {
        RawItem {
            title: "A headline".into(),
            link: link.into(),
            pub_date: date.into(),
            ..RawItem::default()
        }
    }

    #[test]
    fn reads_feed_dates() {
        assert_eq!(
            rfc822("Mon, 07 Dec 2026 03:37:31 GMT").unwrap().unix_ms(),
            1_796_614_651_000
        );
        assert_eq!(
            rfc822("Mon, 07 Dec 2026 04:37:31 +0100"),
            rfc822("Mon, 07 Dec 2026 03:37:31 GMT")
        );
        assert_eq!(
            rfc822("7 Dec 2026 03:37 GMT").unwrap().unix_ms() % 60_000,
            0
        );
        for bad in [
            "",
            "yesterday",
            "Mon, 32 Dec 2026 03:37:31 GMT",
            "Mon, 07 Foo 2026 03:37:31 GMT",
            "Mon, 07 Dec 2026 03:37:31 PST",
        ] {
            assert_eq!(rfc822(bad), None, "{bad}");
        }
    }

    #[test]
    fn links_must_be_the_sources() {
        let date = "Mon, 07 Dec 2026 03:37:31 GMT";
        assert!(
            INVESTINGLIVE
                .check(raw("https://investinglive.com/news/a/", date), NOW)
                .is_ok()
        );
        assert!(
            INVESTINGLIVE
                .check(raw("https://www.investinglive.com/a", date), NOW)
                .is_ok()
        );
        for link in [
            "http://investinglive.com/a",
            "https://investinglive.com.evil.example/a",
            "https://evilinvestinglive.com/a",
            "javascript:alert(1)",
            "https://investinglive.com/a b",
            "",
        ] {
            assert_eq!(
                INVESTINGLIVE.check(raw(link, date), NOW),
                Err(Skip::Invalid),
                "{link}"
            );
        }
    }

    #[test]
    fn old_excluded_and_undated_items_are_skipped() {
        let link = "https://investinglive.com/a";
        assert_eq!(
            INVESTINGLIVE.check(raw(link, "Mon, 07 Sep 2026 03:37:31 GMT"), NOW),
            Err(Skip::Stale)
        );
        assert_eq!(
            INVESTINGLIVE.check(raw(link, "soon"), NOW),
            Err(Skip::Invalid)
        );
        let mut education = raw(link, "Mon, 07 Dec 2026 03:37:31 GMT");
        education.section = "Education".into();
        assert_eq!(INVESTINGLIVE.check(education, NOW), Err(Skip::Excluded));
        assert_eq!(
            INVESTINGLIVE.check(raw(link, "Tue, 08 Dec 2026 03:37:31 GMT"), NOW),
            Err(Skip::Invalid)
        );
        let ahead = INVESTINGLIVE
            .check(raw(link, "Mon, 07 Dec 2026 04:40:00 GMT"), NOW)
            .unwrap();
        assert_eq!(ahead.published_at, NOW);
    }

    #[test]
    fn the_same_story_has_one_id() {
        let source = NewsSourceId::Investinglive;
        assert_eq!(
            article_id(source, "https://investinglive.com/a/"),
            article_id(source, "https://investinglive.com/a")
        );
        assert_ne!(
            article_id(source, "https://investinglive.com/a"),
            article_id(NewsSourceId::Simulated, "https://investinglive.com/a")
        );
    }
}
