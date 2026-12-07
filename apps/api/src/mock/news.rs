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
    intelligence::ingest::{FeedTransport, Fetched, Validators},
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

const DAYS: [&str; 7] = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/// `at` as an RFC 822 date in GMT, as feeds write it.
pub fn rfc822(at: Timestamp) -> String {
    let seconds = at.unix_ms().div_euclid(1_000);
    let days = seconds.div_euclid(86_400);
    let rest = seconds.rem_euclid(86_400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted + 2) / 5 + 1;
    let month = if shifted < 10 {
        shifted + 3
    } else {
        shifted - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!(
        "{}, {day:02} {} {year} {:02}:{:02}:{:02} GMT",
        DAYS[usize::try_from(days.rem_euclid(7)).unwrap_or(0)],
        MONTHS[usize::try_from(month - 1).unwrap_or(0)],
        rest / 3_600,
        rest % 3_600 / 60,
        rest % 60
    )
}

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

/// The simulated wire's document at `now`, and its ETag.
pub fn document(now: Timestamp) -> (String, String) {
    let every = i64::try_from(EVERY.as_millis()).unwrap_or(i64::MAX);
    let newest = now.unix_ms().div_euclid(every);
    let wire = seed("dexera-news");
    let items: String = (0..SHOWN)
        .map(|back| {
            let slot = newest - back;
            let index = usize::try_from(hash(wire, slot) % STORIES.len() as u64).unwrap_or(0);
            let story = &STORIES[index];
            // Each story lands a few minutes into its slot.
            let minutes = i64::try_from(hash(wire ^ 1, slot) % 15).unwrap_or(0);
            let published = Timestamp::from_unix_ms(slot * every + minutes * 60_000).min(now);
            let link = format!(
                "https://news.example.com/story/{slot}-{}",
                slug(story.headline)
            );
            format!(
                "<item><title><![CDATA[{}]]></title><pubDate>{}</pubDate>\
                 <dc:creator>Simulated desk</dc:creator><category><![CDATA[{}]]></category>\
                 <guid isPermaLink=\"true\">{link}</guid><link>{link}</link>\
                 <description><![CDATA[<p>{}</p>]]></description></item>",
                story.headline,
                rfc822(published),
                story.section,
                escape(story.body),
            )
        })
        .collect();
    let document = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
         <rss version=\"2.0\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><channel>\
         <title>Simulated wire</title><link>https://news.example.com/</link>{items}</channel></rss>"
    );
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
impl FeedTransport for MockFeed {
    async fn get(&self, _url: &str, validators: &Validators, max_bytes: usize) -> Fetched {
        let (body, etag) = document(self.clock.now());
        if validators.etag.as_deref() == Some(etag.as_str()) {
            return Fetched::Unchanged;
        }
        if body.len() > max_bytes {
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
    use crate::intelligence::source::{self, SIMULATED};

    #[test]
    fn dates_read_back() {
        for ms in [0, 1_796_614_651_000, 951_782_400_000, 4_102_444_800_000] {
            let at = Timestamp::from_unix_ms(ms);
            assert_eq!(source::rfc822(&rfc822(at)), Some(at), "{}", rfc822(at));
        }
        assert_eq!(
            rfc822(Timestamp::from_unix_ms(1_796_614_651_000)),
            "Mon, 07 Dec 2026 03:37:31 GMT"
        );
    }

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
