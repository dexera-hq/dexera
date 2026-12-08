//! Sources: where Intelligence comes from, what each licence lets Dexera keep, and the state a
//! source keeps between runs. A source is an adapter: a `SourceDescriptor` (id, kind, cadence,
//! licence) plus its kind's reader. News feeds are `FeedSource`s, whose `parse` turns one fetched
//! document into checked `SourceItem`s; positioning reports (`positioning::report`), candles
//! (`stats`) and schedules (`calendar`) have their own. Everything shared (state, status,
//! failures, the transport and its bounds) lives here, so a new source is a new adapter
//! (ADR 0019, ADR 0020).

use std::time::Duration;

use sha2::{Digest, Sha256};

use super::{
    ArticleId, NewsCategory, SourceId, SourceKind, SourceStatus, StoredField,
    rss::{self, FeedError, RawItem},
};
use crate::clock::{Timestamp, days};

/// Items published further back are not stored: the feed only shows them because it is slow.
pub const MAX_AGE: Duration = days(30);
/// Clocks differ; a date slightly ahead is kept as now.
const FUTURE_TOLERANCE: Duration = Duration::from_secs(10 * 60);
/// Characters of a byline kept.
const AUTHOR_CHARS: usize = 80;
/// Characters of a section kept.
const SECTION_CHARS: usize = 60;
/// Bytes of a link kept; longer ones refuse the item.
pub const MAX_URL_BYTES: usize = 2_048;
/// How often every news source is read: `worker_entry`'s news cron, which
/// `tests/write_budget.rs` holds to it.
pub const CADENCE: Duration = Duration::from_secs(5 * 60);
/// Largest feed document read.
const MAX_FEED_BYTES: usize = 1024 * 1024;

/// What a news source's terms let Dexera keep: what identifies a story and sends people to it,
/// never its text.
pub const IDENTIFYING: &[StoredField] = &[
    StoredField::Headline,
    StoredField::Link,
    StoredField::PublishedAt,
    StoredField::Byline,
    StoredField::Section,
];

/// What Dexera may keep and show of a source, and why.
#[derive(Debug, Clone, Copy)]
pub struct Licence {
    /// Kept and shown. Never an article's text unless listed.
    pub stores: &'static [StoredField],
    /// Whether a model may rewrite the source's text. Needs the publisher's written consent.
    pub rewriting: bool,
    pub terms_url: &'static str,
    /// What the terms say and what Dexera does about it, for people.
    pub note: &'static str,
}

/// A source as Dexera knows it, whatever its kind.
#[derive(Debug, Clone, Copy)]
pub struct SourceDescriptor {
    pub id: SourceId,
    pub name: &'static str,
    pub kind: SourceKind,
    pub home_url: &'static str,
    /// How often its runs are scheduled (`worker_entry`'s crons and slots).
    pub cadence: Duration,
    pub licence: Licence,
}

/// What a source keeps between runs, in `intel_sources`, whatever its kind.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceState {
    pub source: SourceId,
    pub status: SourceStatus,
    /// The validators of the last document read, sent back so an unchanged one costs nothing.
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub checked_at: Option<Timestamp>,
    pub changed_at: Option<Timestamp>,
    /// Runs that failed in a row.
    pub failures: u32,
    /// The UTC day (`Timestamp::day`) `day_items` counts.
    pub day: i64,
    /// Items stored on `day`, which each kind caps.
    pub day_items: u32,
    /// How far the source has been read, in the kind's own terms: the latest report date
    /// stored, or the next market to compute. None before the first read.
    pub cursor: Option<String>,
}

/// Longest cursor kept.
pub const MAX_CURSOR_BYTES: usize = 64;

impl SourceState {
    pub fn new(source: SourceId) -> Self {
        Self {
            source,
            status: SourceStatus::Waiting,
            etag: None,
            last_modified: None,
            checked_at: None,
            changed_at: None,
            failures: 0,
            day: 0,
            day_items: 0,
            cursor: None,
        }
    }

    /// The state as a run at `now` starts it: the day's count starts over on a new UTC day.
    pub fn starting(previous: Option<Self>, source: SourceId, now: Timestamp) -> Self {
        let mut state = previous.unwrap_or_else(|| Self::new(source));
        let today = now.day();
        if state.day != today {
            state.day = today;
            state.day_items = 0;
        }
        state.checked_at = Some(now);
        state
    }

    /// Records how the run went: a healthy status resets the failures, any other adds one.
    pub fn finish(&mut self, status: SourceStatus) {
        self.status = status;
        self.failures = if status.is_healthy() {
            0
        } else {
            self.failures.saturating_add(1)
        };
    }

    /// Room left today under `cap` items.
    pub fn room(&self, cap: u32) -> u32 {
        cap.saturating_sub(self.day_items)
    }
}

/// A news feed: the document fetched on each run, the hosts its links may point to and the
/// largest document read.
#[derive(Debug, Clone, Copy)]
pub struct FeedSource {
    pub source: SourceDescriptor,
    /// The document fetched on each run.
    pub feed_url: &'static str,
    /// Links must point to one of these hosts, over https.
    pub hosts: &'static [&'static str],
    /// Largest document read; a larger one is refused before it is parsed.
    pub max_bytes: usize,
}

/// The source's sections Dexera does not ingest: they are not news.
const SKIPPED_SECTIONS: [&str; 1] = ["education"];

/// The investingLive feed of every story (formerly ForexLive). Its terms of use reserve all
/// content and forbid copying or republishing it without written consent; the feed is offered
/// for reading. Dexera keeps the headline, link, time, byline and section, which identify the
/// story and send people to it, and derives everything else itself (ADR 0019).
pub const INVESTINGLIVE: FeedSource = FeedSource {
    source: SourceDescriptor {
        id: SourceId::Investinglive,
        name: "investingLive",
        kind: SourceKind::Rss,
        home_url: "https://investinglive.com/",
        cadence: CADENCE,
        licence: Licence {
            stores: IDENTIFYING,
            rewriting: false,
            terms_url: "https://investinglive.com/terms-of-use/",
            note: "investingLive reserves its content and asks for written consent to copy or republish it. Dexera keeps the headline, link, time, byline and section, links every story to its page, and writes its own summary and impact from them. The story's text is read once to classify it and is never stored or shown.",
        },
    },
    feed_url: "https://investinglive.com/feed/",
    hosts: &["investinglive.com"],
    max_bytes: MAX_FEED_BYTES,
};

/// The offline stand-in for local development and tests (`mock::news`). Its stories are made up
/// and link to a reserved domain.
pub const SIMULATED: FeedSource = FeedSource {
    source: SourceDescriptor {
        id: SourceId::Simulated,
        name: "Simulated wire",
        kind: SourceKind::Rss,
        home_url: "https://news.example.com/",
        cadence: CADENCE,
        licence: Licence {
            stores: IDENTIFYING,
            rewriting: false,
            terms_url: "https://news.example.com/terms/",
            note: "Made-up stories for local development and tests. They follow the same rules as a real source.",
        },
    },
    feed_url: "https://news.example.com/feed/",
    hosts: &["news.example.com"],
    max_bytes: MAX_FEED_BYTES,
};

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
pub fn article_id(source: SourceId, key: &str) -> ArticleId {
    let canonical = key.trim().trim_end_matches('/');
    let digest = Sha256::digest(format!("{}\n{canonical}", source.as_str()).as_bytes());
    ArticleId::from_digest(&digest[..16])
}

impl FeedSource {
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
        let published = rss::parse_date(&raw.pub_date).ok_or(Skip::Invalid)?;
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
            id: article_id(self.source.id, key),
            url: url.to_owned(),
            title: title.to_owned(),
            author: (!author.is_empty() && author.chars().all(|c| !c.is_control()))
                .then(|| author.chars().take(AUTHOR_CHARS).collect()),
            section: section(&raw.section),
            section_text: raw.section.trim().chars().take(SECTION_CHARS).collect(),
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
    /// The document held more items than `rss::MAX_ITEMS`; the rest were not read.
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
    fn a_link_too_long_is_refused_not_cut() {
        let link = format!("https://investinglive.com/{}", "a".repeat(MAX_URL_BYTES));
        let document = format!(
            "<rss><channel><item><title>A headline</title><link>{link}</link>\
             <pubDate>Mon, 07 Dec 2026 03:37:31 GMT</pubDate></item></channel></rss>"
        );
        let parsed = INVESTINGLIVE.parse(&document, NOW).unwrap();
        assert_eq!((parsed.items.len(), parsed.invalid), (0, 1));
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
        let source = SourceId::Investinglive;
        assert_eq!(
            article_id(source, "https://investinglive.com/a/"),
            article_id(source, "https://investinglive.com/a")
        );
        assert_ne!(
            article_id(source, "https://investinglive.com/a"),
            article_id(SourceId::Simulated, "https://investinglive.com/a")
        );
    }
}
