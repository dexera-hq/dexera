//! A simulated news wire, for offline development and the browser tests (`NEWS=mock`).
//!
//! It answers the ingester's fetch with an RSS document that is a pure function of the time: a
//! new story every `EVERY`, the latest `SHOWN` of them, each picked from `STORIES` by a seeded
//! hash. The stories are made up for Dexera and link to a reserved domain. The document's ETag is
//! its newest story, so a run within the same slot gets 304, as a real feed would answer.

use std::{sync::Arc, time::Duration};

use async_trait::async_trait;

use super::{hash, seed};
use crate::{
    clock::{Clock, Timestamp},
    intelligence::{
        fetch::{FetchRequest, Fetched, SourceTransport, Validators},
        rss,
        source::SIMULATED,
    },
};

/// A new story this often.
pub const EVERY: Duration = Duration::from_secs(20 * 60);
/// Stories in the document, as investingLive shows 25.
pub const SHOWN: i64 = 25;

/// A made-up story: its section, headline and the words its body opens with.
struct Story {
    section: &'static str,
    headline: &'static str,
    body: &'static str,
}

const fn story(section: &'static str, headline: &'static str, body: &'static str) -> Story {
    Story {
        section,
        headline,
        body,
    }
}

/// Simulated stories, written for Dexera. Their words exercise every category and channel.
const STORIES: [Story; 24] = [
    story(
        "Cryptocurrency",
        "Bitcoin climbs past a round number as spot ETF inflows build",
        "Bitcoin gained through the session while ETF inflows rose for a third day.",
    ),
    story(
        "Cryptocurrency",
        "Ether slides after a lending protocol exploit drains a pool",
        "Ethereum fell as the exploit spread worry across DeFi.",
    ),
    story(
        "Central Banks",
        "Fed minutes show officials open to a rate cut early next year",
        "Several members saw room for easing if inflation keeps cooling.",
    ),
    story(
        "Central Banks",
        "ECB keeps rates on hold and warns against early cut bets",
        "Lagarde said policy stays tight; markets trimmed easing bets.",
    ),
    story(
        "Central Banks",
        "Bank of Japan signals another hike as wages firm",
        "The BoJ said higher wages support tightening into spring.",
    ),
    story(
        "Commodities",
        "Gold hits a record high as the dollar softens",
        "Bullion rose as yields fell and haven demand stayed firm.",
    ),
    story(
        "Commodities",
        "Oil jumps after a tanker attack near the strait",
        "Crude rallied as the attack raised shipping insurance costs.",
    ),
    story(
        "Commodities",
        "Crude slips as OPEC weighs higher output",
        "Brent fell after reports that producers may add barrels.",
    ),
    story(
        "News",
        "US CPI cools more than expected in the latest print",
        "Inflation eased across shelter and goods, lifting rate cut odds.",
    ),
    story(
        "News",
        "Payrolls beat forecasts as unemployment holds steady",
        "Nonfarm payrolls rose more than economists expected.",
    ),
    story(
        "News",
        "Retail sales miss as holiday spending stays cautious",
        "Consumers held back, and retail sales fell short of estimates.",
    ),
    story(
        "Cryptocurrency",
        "Solana network activity surges to a yearly high",
        "Solana transactions rose as new tokens launched.",
    ),
    story(
        "Cryptocurrency",
        "Regulator approves a new stablecoin framework",
        "The SEC approved rules for stablecoin issuers after a long review.",
    ),
    story(
        "Cryptocurrency",
        "XRP drops as the lawsuit appeal drags on",
        "Ripple fell after the court delayed a ruling.",
    ),
    story(
        "Cryptocurrency",
        "Hyperliquid volumes jump as perpetual traders return",
        "Hyperliquid recorded higher open interest across markets.",
    ),
    story(
        "Stocks",
        "Nasdaq rallies as chip earnings beat estimates",
        "Stocks rose after strong earnings from chipmakers.",
    ),
    story(
        "Stocks",
        "S&P 500 falls as tech shares slide into the close",
        "Equities dropped as investors took profits.",
    ),
    story(
        "Forex",
        "Dollar climbs as Treasury yields rise",
        "The USD gained against the euro and the yen.",
    ),
    story(
        "Forex",
        "Yen strengthens on intervention warnings",
        "USD/JPY fell after officials warned on currency moves.",
    ),
    story(
        "News",
        "Ceasefire talks advance as both sides agree to a truce",
        "Officials said the truce would hold through the weekend.",
    ),
    story(
        "News",
        "Missile strikes escalate the conflict and lift haven demand",
        "Fresh attacks raised fears of a wider war; gold rose.",
    ),
    story(
        "Technical Analysis",
        "Bitcoin technical analysis: support holds at the moving average",
        "BTC tested support near the 200-day moving average.",
    ),
    story(
        "Technical Analysis",
        "Ether chart: resistance caps the rebound",
        "ETH met resistance at the prior breakout level.",
    ),
    story(
        "Cryptocurrency",
        "Chainlink and Avalanche gain as tokenization deals grow",
        "Chainlink rose with Avalanche after new partnerships.",
    ),
];

fn slug(text: &str) -> String {
    text.to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .take(8)
        .collect::<Vec<_>>()
        .join("-")
}

/// Escapes text for an XML element.
fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// The page of a simulated story, on the simulated source's host.
pub fn story_link(slug: &str) -> String {
    format!("{}story/{slug}", SIMULATED.source.home_url)
}

/// One item of a simulated feed.
#[derive(Debug, Clone)]
pub struct FeedItem<'a> {
    pub link: String,
    pub title: &'a str,
    pub section: &'a str,
    /// The words the story opens with, as its description's paragraph.
    pub body: &'a str,
    pub published: Timestamp,
}

/// An RSS document of `items`, as the simulated wire writes it.
pub fn feed<'a>(items: impl IntoIterator<Item = FeedItem<'a>>) -> String {
    let items: String = items
        .into_iter()
        .map(|item| {
            format!(
                "<item><title><![CDATA[{}]]></title><pubDate>{}</pubDate>\
                 <dc:creator>Simulated desk</dc:creator><category><![CDATA[{}]]></category>\
                 <guid isPermaLink=\"true\">{link}</guid><link>{link}</link>\
                 <description><![CDATA[<p>{}</p>]]></description></item>",
                item.title,
                rss::format_date(item.published),
                item.section,
                escape(item.body),
                link = item.link,
            )
        })
        .collect();
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
         <rss version=\"2.0\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><channel>\
         <title>{}</title><link>{}</link>{items}</channel></rss>",
        SIMULATED.source.name, SIMULATED.source.home_url
    )
}

/// The simulated wire's document at `now`, and its ETag.
pub fn document(now: Timestamp) -> (String, String) {
    let every = i64::try_from(EVERY.as_millis()).unwrap_or(i64::MAX);
    let newest = now.unix_ms().div_euclid(every);
    let wire = seed("dexera-news");
    let document = feed((0..SHOWN).map(|back| {
        let slot = newest - back;
        let index = usize::try_from(hash(wire, slot) % STORIES.len() as u64).unwrap_or(0);
        let story = &STORIES[index];
        // Each story lands a few minutes into its slot.
        let minutes = i64::try_from(hash(wire ^ 1, slot) % 15).unwrap_or(0);
        FeedItem {
            link: story_link(&format!("{slot}-{}", slug(story.headline))),
            title: story.headline,
            section: story.section,
            body: story.body,
            published: Timestamp::from_unix_ms(slot * every + minutes * 60_000).min(now),
        }
    }));
    (document, format!("W/\"{newest}\""))
}

/// Answers the ingester with `document`, or 304 while the newest story is the same.
pub struct MockFeed {
    clock: Arc<dyn Clock>,
}

impl MockFeed {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self { clock }
    }
}

#[async_trait]
impl SourceTransport for MockFeed {
    async fn get(&self, request: &FetchRequest<'_>) -> Fetched {
        let (body, etag) = document(self.clock.now());
        if request.validators.etag.as_deref() == Some(etag.as_str()) {
            return Fetched::Unchanged;
        }
        if body.len() > request.max_bytes {
            return Fetched::Oversized;
        }
        Fetched::Document {
            body: body.into_bytes(),
            validators: Validators {
                etag: Some(etag),
                last_modified: None,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wire_is_a_feed_the_simulated_source_reads() {
        let now = Timestamp::from_unix_ms(1_796_614_651_000);
        let (document, _) = document(now);
        let parsed = SIMULATED.parse(&document, now).unwrap();
        assert_eq!(parsed.invalid, 0);
        assert_eq!(parsed.items.len() + parsed.duplicates, SHOWN as usize);
        assert!(parsed.items.iter().all(|item| item.published_at <= now));
    }
}
