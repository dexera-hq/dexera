//! A scripted assistant that answers from real evidence ports.
//!
//! It reads candles and the ticker through `MarketData` (so it works the same against a real
//! provider later), picks a topic from keywords in the question, cites the market data and
//! simulated headlines it used, and refuses buy and sell signals, as the product requires of
//! every assistant. It streams like a model with tools: a plan as reasoning, one tool call per
//! piece of evidence, a short analysis, then the cited answer in small paced deltas. Attached
//! account data is simulated (`super::account`) and cited after the market evidence.

use std::{sync::Arc, time::Duration};

use futures_util::{StreamExt, future, stream, stream::BoxStream};

use super::{
    account::{self, Attached},
    format::{percent, price},
    hash, seed,
};
use crate::{
    assistant::{
        Assistant, AssistantEvent, Citation, Conversation, DeclineReason, EvidenceKind, ToolCall,
        ToolName, ToolStatus,
    },
    clock::{Clock, Timer, Timestamp},
    error::ApiError,
    market::{Candle, DataSource, Instrument, InstrumentKind, Interval, MarketData, Ticker},
    portfolio::SimulatedWallets,
};

/// Candles read as evidence for each reply.
const EVIDENCE_CANDLES: u32 = 48;
const WORDS_PER_DELTA: usize = 3;
const DELTA_PACE: Duration = Duration::from_millis(30);
const REASONING_PACE: Duration = Duration::from_millis(20);
/// Time before the first reasoning arrives, as a model takes to start.
const FIRST_TOKEN: Duration = Duration::from_millis(400);
const TOOL_START: Duration = Duration::from_millis(120);
const NEWS_BUCKET_SECONDS: i64 = 6 * 60 * 60;
const NEWS_SOURCE: &str = "Simulated newswire";
const ACCOUNT_SOURCE: &str = "Simulated account";
const ACCOUNT_UNAVAILABLE: &str = "Account data is unavailable";
/// Citation ids: the candles, the ticker, then the headlines, then attachments.
const CANDLES: u32 = 1;
const TICKER: u32 = 2;
const FIRST_HEADLINE: u32 = 3;
const SECOND_HEADLINE: u32 = FIRST_HEADLINE + 1;
const OVERVIEW_CLOSER: &str =
    "Want to go deeper? I can walk you through key levels, volatility or the latest news.";

const HEADLINES: [&str; 12] = [
    "{base} funding rates settle after a volatile weekend",
    "Exchange inflows of {base} rise for a third session",
    "Options desks report heavier demand for {base} downside protection",
    "Large {base} transfers between custody wallets draw attention",
    "Market makers widen {base} quotes ahead of macro data",
    "{base} open interest climbs as leverage returns",
    "Analysts debate whether {base} liquidity is thinning",
    "Developers publish a roadmap update for the {base} ecosystem",
    "{base} spot volumes lag derivatives volumes this week",
    "Treasury buyers add to {base} holdings, filings show",
    "Regulatory comments weigh on {base} sentiment",
    "{base} basis trade returns as futures premiums widen",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Topic {
    Signal,
    News,
    Volatility,
    Levels,
    Overview,
}

impl Topic {
    /// Matches whole words, so "how long" or "buyers" never read as a trade request. `stems`
    /// match the start of a word ("volatil" for volatile and volatility); phrases match
    /// consecutive words.
    fn of(question: &str) -> Self {
        let question = question.to_lowercase();
        let words: Vec<&str> = question
            .split(|c: char| !c.is_alphanumeric())
            .filter(|word| !word.is_empty())
            .collect();
        let word = |list: &[&str]| words.iter().any(|word| list.contains(word));
        let stem = |list: &[&str]| {
            words
                .iter()
                .any(|word| list.iter().any(|stem| word.starts_with(stem)))
        };
        let phrase = |list: &[&str]| {
            list.iter().any(|phrase| {
                let parts: Vec<&str> = phrase.split(' ').collect();
                words.windows(parts.len()).any(|window| window == parts)
            })
        };
        if word(&[
            "buy", "buying", "sell", "selling", "entry", "signal", "signals", "target", "targets",
        ]) || phrase(&[
            "take profit",
            "stop loss",
            "go long",
            "go short",
            "going long",
            "going short",
            "long or short",
            "short or long",
            "should i long",
            "should i short",
        ]) {
            Self::Signal
        } else if word(&["news", "why", "happening"]) || stem(&["headline", "catalyst"]) {
            Self::News
        } else if stem(&["volatil", "risk", "swing"]) {
            Self::Volatility
        } else if word(&["range", "high", "highs", "low", "lows"])
            || stem(&["support", "resistance", "level"])
        {
            Self::Levels
        } else {
            Self::Overview
        }
    }
}

fn tool_duration(name: ToolName) -> Duration {
    Duration::from_millis(match name {
        ToolName::MarketCandles => 450,
        ToolName::MarketTicker => 250,
        ToolName::NewsSearch => 600,
        ToolName::AccountData => 300,
    })
}

/// Statistics over the evidence candles and ticker.
struct Stats {
    count: usize,
    change: f64,
    up_candles: usize,
    volatility: f64,
    high: f64,
    low: f64,
    position: f64,
}

impl Stats {
    fn new(candles: &[Candle]) -> Option<Self> {
        let (first, last) = (candles.first()?, candles.last()?);
        if candles.len() < 2 || first.open <= 0.0 {
            return None;
        }
        let returns: Vec<f64> = candles
            .windows(2)
            .map(|pair| (pair[1].close / pair[0].close).ln())
            .collect();
        let mean = returns.iter().sum::<f64>() / returns.len() as f64;
        let variance = returns
            .iter()
            .map(|value| (value - mean).powi(2))
            .sum::<f64>()
            / returns.len() as f64;
        let high = candles.iter().map(|c| c.high).fold(f64::MIN, f64::max);
        let low = candles.iter().map(|c| c.low).fold(f64::MAX, f64::min);
        Some(Self {
            count: candles.len(),
            change: last.close / first.open - 1.0,
            up_candles: candles.iter().filter(|c| c.close > c.open).count(),
            volatility: variance.sqrt(),
            high,
            low,
            position: if high > low {
                (last.close - low) / (high - low)
            } else {
                0.5
            },
        })
    }
}

fn market_label(source: DataSource) -> &'static str {
    match source {
        DataSource::Simulated => "Simulated market data",
        DataSource::Hyperliquid => "Hyperliquid market data",
    }
}

fn symbol(instrument: &Instrument) -> String {
    match instrument.kind {
        InstrumentKind::Perpetual => format!("{} perpetual", instrument.base),
        InstrumentKind::Spot => format!("{}/{}", instrument.base, instrument.quote),
    }
}

/// Two deterministic simulated headlines for the asset, one from each of the last two
/// completed six hour windows, newest first.
fn headlines(base: &str, now: Timestamp) -> [(String, Timestamp); 2] {
    let current = now
        .unix_ms()
        .div_euclid(1000)
        .div_euclid(NEWS_BUCKET_SECONDS);
    let seed = seed(base);
    let pick = |bucket: i64| (hash(seed, bucket) % HEADLINES.len() as u64) as usize;
    // Two windows can draw the same template; the older one then takes the next, so the pair
    // never repeats a headline.
    let newest = pick(current - 1);
    [1, 2].map(|age| {
        let bucket = current - age;
        let mut index = pick(bucket);
        if age == 2 && index == newest {
            index = (index + 1) % HEADLINES.len();
        }
        let template = HEADLINES[index];
        let offset = (hash(seed ^ 1, bucket) % NEWS_BUCKET_SECONDS as u64) as i64;
        let published = bucket * NEWS_BUCKET_SECONDS + offset;
        (
            template.replace("{base}", base),
            Timestamp::from_unix_ms(published * 1000),
        )
    })
}

struct Evidence<'a> {
    conversation: &'a Conversation,
    stats: Stats,
    ticker: Ticker,
    news: [(String, Timestamp); 2],
    /// What the attachments show, or `None` when the account could not be priced.
    attached: Option<Vec<Attached>>,
}

impl Evidence<'_> {
    fn decimals(&self) -> u8 {
        self.conversation.instrument.price_decimals
    }

    fn day_change(&self) -> f64 {
        self.ticker.change_24h()
    }

    fn direction(&self) -> &'static str {
        if self.day_change() >= 0.0 {
            "up"
        } else {
            "down"
        }
    }

    /// The size of the 24 hour move, such as "1.25%", to follow `direction`.
    fn day_move(&self) -> String {
        percent(self.day_change().abs())
            .trim_start_matches('+')
            .to_owned()
    }

    fn headline_count(topic: Topic) -> usize {
        match topic {
            Topic::News => 2,
            Topic::Signal | Topic::Overview => 1,
            Topic::Volatility | Topic::Levels => 0,
        }
    }

    /// The answer: the topic's text, what the attachments show, then any closing offer.
    fn text(&self, topic: Topic) -> String {
        let mut text = self.topic_text(topic);
        match &self.attached {
            Some(attached) if !attached.is_empty() => {
                text.push_str("\n\nFrom what you attached:\n");
                for (item, id) in attached.iter().zip(self.first_attachment_id(topic)..) {
                    text.push_str(&format!("\n- {} [{id}].", item.sentence));
                }
                if attached.len() < self.conversation.attachments.len() {
                    text.push_str("\n\nSome attached account data is unavailable; I have only used the reads that succeeded.");
                }
            }
            Some(_) => {}
            None => text.push_str(
                "\n\nI couldn't read what you attached, so this answer rests on market evidence only.",
            ),
        }
        if topic == Topic::Overview {
            text.push_str("\n\n");
            text.push_str(OVERVIEW_CLOSER);
        }
        text
    }

    /// Attachments are cited after the candles, the ticker and the topic's headlines.
    fn first_attachment_id(&self, topic: Topic) -> u32 {
        FIRST_HEADLINE + Self::headline_count(topic) as u32
    }

    fn topic_text(&self, topic: Topic) -> String {
        let symbol = symbol(&self.conversation.instrument);
        let interval = self.conversation.interval.label();
        let decimals = self.decimals();
        let stats = &self.stats;
        let last = price(self.ticker.last, decimals);
        let headline = &self.news[0].0;
        let snapshot = format!(
            "{symbol} last traded at {last}, {direction} {change} over 24 hours [{TICKER}]. Over the last {count} {interval} candles the price moved {move_} and {ups} of {count} candles closed higher [{CANDLES}].",
            direction = self.direction(),
            change = self.day_move(),
            count = stats.count,
            move_ = percent(stats.change),
            ups = stats.up_candles,
        );
        match topic {
            Topic::Signal => format!(
                "I can't tell you whether to buy or sell. I explain the evidence and leave the decision to you.\n\n{snapshot}\n\nThe 24 hour range runs from {low} to {high} [{TICKER}], and the latest headline reads \"{headline}\" [{FIRST_HEADLINE}]. Size any position against a loss you can accept.",
                low = price(self.ticker.low_24h, decimals),
                high = price(self.ticker.high_24h, decimals),
            ),
            Topic::News => format!(
                "Recent headlines for {base}:\n\n- {first} [{FIRST_HEADLINE}]\n- {second} [{SECOND_HEADLINE}]\n\nMeanwhile {symbol} is {direction} {change} over 24 hours [{TICKER}] and moved {move_} across the last {count} {interval} candles [{CANDLES}]. Headlines describe sentiment; on their own they don't show what moved the price.",
                base = self.conversation.instrument.base,
                move_ = percent(stats.change),
                count = stats.count,
                first = self.news[0].0,
                second = self.news[1].0,
                direction = self.direction(),
                change = self.day_move(),
            ),
            Topic::Volatility => format!(
                "The typical move per {interval} candle over the last {count} candles is {volatility:.2}% [{CANDLES}]. Over 24 hours {symbol} traded between {low} and {high}, a spread of {spread:.2}% of the last price [{TICKER}].\n\nHigher readings mean wider swings in both directions, so stops placed close to the price trigger more often.",
                count = stats.count,
                volatility = stats.volatility * 100.0,
                low = price(self.ticker.low_24h, decimals),
                high = price(self.ticker.high_24h, decimals),
                spread = (self.ticker.high_24h - self.ticker.low_24h) / self.ticker.last * 100.0,
            ),
            Topic::Levels => format!(
                "Over the last {count} {interval} candles the highest high was {high} and the lowest low {low} [{CANDLES}]. At {last}, the price sits {position:.0}% of the way up that range.\n\nThe 24 hour high is {day_high} and the low {day_low} [{TICKER}]. These are observed extremes, not predictions of where the price will turn.",
                count = stats.count,
                high = price(stats.high, decimals),
                low = price(stats.low, decimals),
                position = stats.position * 100.0,
                day_high = price(self.ticker.high_24h, decimals),
                day_low = price(self.ticker.low_24h, decimals),
            ),
            Topic::Overview => format!(
                "{snapshot}\n\n- Range: 24 hour high {high}, low {low} [{TICKER}].\n- Volatility: the typical move per {interval} candle is {volatility:.2}% [{CANDLES}].\n- News: \"{headline}\" [{FIRST_HEADLINE}].",
                high = price(self.ticker.high_24h, decimals),
                low = price(self.ticker.low_24h, decimals),
                volatility = stats.volatility * 100.0,
            ),
        }
    }

    /// What the assistant sets out to do, before it has any evidence.
    fn plan(conversation: &Conversation, topic: Topic) -> String {
        let plan = Self::topic_plan(conversation, topic);
        let names: Vec<&str> = conversation
            .attachments
            .iter()
            .map(|&kind| account::subject(kind))
            .collect();
        match names.split_last() {
            None => plan,
            Some((last, [])) => format!(
                "{plan} You attached {last}, so I'll read it and relate the evidence to it."
            ),
            Some((last, rest)) => format!(
                "{plan} You attached {} and {last}, so I'll read them and relate the evidence to them.",
                rest.join(", ")
            ),
        }
    }

    fn topic_plan(conversation: &Conversation, topic: Topic) -> String {
        let symbol = symbol(&conversation.instrument);
        let interval = conversation.interval.label();
        let base = &conversation.instrument.base;
        match topic {
            Topic::Signal => format!(
                "This asks for a trade decision on {symbol}. I don't give buy or sell signals, so I'll lay out the evidence instead: recent {interval} candles, the 24 hour ticker and the latest headline."
            ),
            Topic::News => format!(
                "The question is about news for {base}. I'll search recent headlines, then check how {symbol} traded on the {interval} chart so the headlines have context."
            ),
            Topic::Volatility => format!(
                "The question is about volatility on {symbol}. I'll read recent {interval} candles to measure the typical move per candle, and the 24 hour ticker for the day's range."
            ),
            Topic::Levels => format!(
                "The question is about price levels on {symbol}. I'll read recent {interval} candles for the highest high and lowest low, and the 24 hour ticker for the day's extremes."
            ),
            Topic::Overview => format!(
                "The question asks for a summary of {symbol}. I'll read recent {interval} candles and the 24 hour ticker, and check the latest headline."
            ),
        }
    }

    /// What the assistant makes of the evidence before it answers.
    fn analysis(&self, topic: Topic) -> String {
        let stats = &self.stats;
        let observed = format!(
            "{ups} of {count} candles closed higher and the price moved {move_} over them. The last price is {last}, {direction} {change} on the day.",
            ups = stats.up_candles,
            count = stats.count,
            move_ = percent(stats.change),
            last = price(self.ticker.last, self.decimals()),
            direction = self.direction(),
            change = self.day_move(),
        );
        let next = match topic {
            Topic::Signal => {
                "I'll open by declining the signal and keep the rest factual.".to_owned()
            }
            Topic::News => {
                "The headlines describe sentiment, so I won't claim they caused the move."
                    .to_owned()
            }
            Topic::Volatility => format!(
                "The typical move per candle is {:.2}%, which I'll put next to the 24 hour range.",
                stats.volatility * 100.0
            ),
            Topic::Levels => format!(
                "The price sits {:.0}% of the way up the candle range. I'll present the extremes as observations, not predictions.",
                stats.position * 100.0
            ),
            Topic::Overview => {
                "I'll give the snapshot first, then range, volatility and news as short points."
                    .to_owned()
            }
        };
        format!("\n\n{observed} {next}")
    }

    /// The tool calls behind the evidence, in the order the assistant makes them.
    fn tools(&self, topic: Topic) -> Vec<(ToolCall, ToolStatus, String)> {
        let conversation = self.conversation;
        let headlines = Self::headline_count(topic);
        let candles = (
            ToolName::MarketCandles,
            format!(
                "Reading the last {} {} candles",
                self.stats.count,
                conversation.interval.label()
            ),
            format!(
                "{} candles, {} over the period",
                self.stats.count,
                percent(self.stats.change)
            ),
        );
        let ticker = (
            ToolName::MarketTicker,
            "Checking the 24 hour ticker".to_owned(),
            format!(
                "Last {}, {} in 24 hours",
                price(self.ticker.last, self.decimals()),
                percent(self.day_change())
            ),
        );
        let news = (
            ToolName::NewsSearch,
            format!("Searching {} headlines", conversation.instrument.base),
            match headlines {
                1 => "Found 1 headline".to_owned(),
                count => format!("Found {count} headlines"),
            },
        );
        let order = match (topic, headlines) {
            (Topic::News, _) => vec![news, candles, ticker],
            (_, 0) => vec![candles, ticker],
            _ => vec![candles, ticker, news],
        };
        let read = |kind, status, summary| {
            let label = format!("Reading {}", account::subject(kind));
            (ToolName::AccountData, status, label, summary)
        };
        let attached: Vec<_> = conversation
            .attachments
            .iter()
            .map(|&kind| {
                match self
                    .attached
                    .as_ref()
                    .and_then(|items| items.iter().find(|item| item.kind == kind))
                {
                    Some(item) => read(kind, ToolStatus::Completed, item.summary.clone()),
                    None => read(kind, ToolStatus::Failed, ACCOUNT_UNAVAILABLE.to_owned()),
                }
            })
            .collect();
        order
            .into_iter()
            .map(|(name, label, summary)| (name, ToolStatus::Completed, label, summary))
            .chain(attached)
            .zip(1..)
            .map(|((name, status, label, summary), id)| {
                (ToolCall { id, name, label }, status, summary)
            })
            .collect()
    }

    fn citations(&self, topic: Topic, source: DataSource, now: Timestamp) -> Vec<Citation> {
        let instrument = &self.conversation.instrument;
        let mut citations = vec![
            Citation {
                id: CANDLES,
                kind: EvidenceKind::MarketData,
                title: format!(
                    "{} {} candles, last {}",
                    instrument.id,
                    self.conversation.interval.label(),
                    self.stats.count
                ),
                source: market_label(source).to_owned(),
                observed_at_ms: now,
                url: None,
            },
            Citation {
                id: TICKER,
                kind: EvidenceKind::MarketData,
                title: format!("{} 24 hour ticker", instrument.id),
                source: market_label(source).to_owned(),
                observed_at_ms: self.ticker.time_ms,
                url: None,
            },
        ];
        citations.extend(
            self.news
                .iter()
                .take(Self::headline_count(topic))
                .zip(FIRST_HEADLINE..)
                .map(|((title, published), id)| Citation {
                    id,
                    kind: EvidenceKind::News,
                    title: title.clone(),
                    source: NEWS_SOURCE.to_owned(),
                    observed_at_ms: *published,
                    url: None,
                }),
        );
        citations.extend(
            self.attached
                .iter()
                .flatten()
                .zip(self.first_attachment_id(topic)..)
                .map(|(item, id)| Citation {
                    id,
                    kind: EvidenceKind::Account,
                    title: item.title.clone(),
                    source: ACCOUNT_SOURCE.to_owned(),
                    observed_at_ms: item.observed_at,
                    url: None,
                }),
        );
        citations
    }
}

/// Splits text into deltas of a few words, keeping every character.
fn deltas(text: &str) -> Vec<String> {
    text.split_inclusive(char::is_whitespace)
        .collect::<Vec<_>>()
        .chunks(WORDS_PER_DELTA)
        .map(|words| words.concat())
        .collect()
}

pub struct MockAssistant {
    portfolio: Option<Arc<SimulatedWallets>>,
    market: Arc<dyn MarketData>,
    clock: Arc<dyn Clock>,
    timer: Arc<dyn Timer>,
}

impl MockAssistant {
    pub fn new(market: Arc<dyn MarketData>, clock: Arc<dyn Clock>, timer: Arc<dyn Timer>) -> Self {
        Self {
            market,
            clock,
            timer,
            portfolio: None,
        }
    }
}

impl MockAssistant {
    #[must_use]
    pub fn with_portfolio(mut self, portfolio: Option<Arc<SimulatedWallets>>) -> Self {
        self.portfolio = portfolio;
        self
    }
}

/// An event and the wait before it, so the stream keeps a model's rhythm.
struct Paced {
    pause: Duration,
    event: AssistantEvent,
}

impl Paced {
    fn new(pause: Duration, event: AssistantEvent) -> Self {
        Self { pause, event }
    }

    fn now(event: AssistantEvent) -> Self {
        Self::new(Duration::ZERO, event)
    }
}

/// Reasoning deltas; the first waits as long as a model takes to start.
fn reasoning(text: &str, first: Duration) -> impl Iterator<Item = Paced> {
    deltas(text)
        .into_iter()
        .enumerate()
        .map(move |(index, text)| {
            let pause = if index == 0 { first } else { REASONING_PACE };
            Paced::new(pause, AssistantEvent::Reasoning { text })
        })
}

fn unavailable() -> AssistantEvent {
    AssistantEvent::Error {
        error: ApiError::AssistantUnavailable.body(),
    }
}

async fn compose(
    market: Arc<dyn MarketData>,
    portfolio: Option<Arc<SimulatedWallets>>,
    now: Timestamp,
    conversation: Conversation,
) -> Vec<Paced> {
    let topic = Topic::of(conversation.question());
    let mut events: Vec<Paced> =
        reasoning(&Evidence::plan(&conversation, topic), FIRST_TOKEN).collect();
    let id = &conversation.instrument.id;
    // Only open orders retain the existing hourly price anchor.
    let anchor = async {
        if !conversation
            .attachments
            .contains(&crate::assistant::AssistantAttachment::OpenOrders)
        {
            return None;
        }
        let close = match market
            .candles(id, Interval::OneHour, Some(account::anchor_time(now)), 1)
            .await
        {
            Ok(candles) => candles.and_then(|candles| candles.last().map(|candle| candle.close)),
            Err(_) => {
                tracing::error!("assistant_account_anchor_failed");
                None
            }
        };
        Some(close)
    };
    let ((candles, ticker, anchor), portfolio_snapshot) = future::join(
        future::join3(
            market.candles(id, conversation.interval, None, EVIDENCE_CANDLES),
            market.ticker(id),
            anchor,
        ),
        async {
            if conversation.attachments.is_empty() {
                return None;
            }
            portfolio?.snapshot(conversation.account, now).await.ok()
        },
    )
    .await;
    let stats = match (candles, ticker) {
        (Ok(Some(candles)), Ok(Some(ticker))) => Stats::new(&candles).map(|stats| (stats, ticker)),
        _ => None,
    };
    let Some((stats, ticker)) = stats else {
        tracing::error!("assistant_evidence_unavailable");
        let label = format!(
            "Reading the last {EVIDENCE_CANDLES} {} candles",
            conversation.interval.label()
        );
        let tool = ToolCall {
            id: 1,
            name: ToolName::MarketCandles,
            label,
        };
        events.extend([
            Paced::new(TOOL_START, AssistantEvent::ToolStarted { tool }),
            Paced::new(
                tool_duration(ToolName::MarketCandles),
                AssistantEvent::ToolFinished {
                    id: 1,
                    status: ToolStatus::Failed,
                    summary: "Market data is unavailable".to_owned(),
                },
            ),
            Paced::now(unavailable()),
        ]);
        return events;
    };
    let mut attached = Vec::new();
    for &kind in &conversation.attachments {
        // Nothing of an account is made up before it has a wallet, its orders included.
        let Some(snapshot) = &portfolio_snapshot else {
            continue;
        };
        let Some(snapshot) = snapshot else {
            attached.push(account::unconnected(kind, now));
            continue;
        };
        if kind == crate::assistant::AssistantAttachment::OpenOrders {
            if let Some(Some(anchor)) = anchor {
                attached.push(account::order(
                    conversation.account,
                    &conversation.instrument,
                    anchor,
                    ticker.last,
                    now,
                ));
            }
        } else {
            attached.push(account::portfolio(snapshot, kind));
        }
    }
    let attached = if attached.is_empty() && !conversation.attachments.is_empty() {
        None
    } else {
        Some(attached)
    };
    let evidence = Evidence {
        news: headlines(&conversation.instrument.base, now),
        conversation: &conversation,
        stats,
        ticker,
        attached,
    };
    for (tool, status, summary) in evidence.tools(topic) {
        let (id, name) = (tool.id, tool.name);
        events.push(Paced::new(TOOL_START, AssistantEvent::ToolStarted { tool }));
        events.push(Paced::new(
            tool_duration(name),
            AssistantEvent::ToolFinished {
                id,
                status,
                summary,
            },
        ));
    }
    events.extend(reasoning(&evidence.analysis(topic), REASONING_PACE));
    if topic == Topic::Signal {
        events.push(Paced::now(AssistantEvent::Declined {
            reason: DeclineReason::TradeSignal,
        }));
    }
    events.extend(
        evidence
            .citations(topic, market.source(), now)
            .into_iter()
            .map(|citation| Paced::now(AssistantEvent::Citation { citation })),
    );
    events.extend(
        deltas(&evidence.text(topic))
            .into_iter()
            .map(|text| Paced::new(DELTA_PACE, AssistantEvent::Delta { text })),
    );
    events.push(Paced::now(AssistantEvent::Done {}));
    events
}

impl Assistant for MockAssistant {
    fn reply(&self, conversation: Conversation) -> BoxStream<'static, AssistantEvent> {
        let timer = self.timer.clone();
        stream::once(compose(
            self.market.clone(),
            self.portfolio.clone(),
            self.clock.now(),
            conversation,
        ))
        .flat_map(stream::iter)
        .then(move |Paced { pause, event }| {
            let pause = (!pause.is_zero()).then(|| timer.sleep(pause));
            async move {
                if let Some(pause) = pause {
                    pause.await;
                }
                event
            }
        })
        .boxed()
    }
}

#[cfg(test)]
mod tests {
    use async_trait::async_trait;
    use futures_util::future::BoxFuture;

    use super::*;
    use crate::{
        assistant::{AssistantAttachment, ChatMessage, ChatRole},
        market::{FundingPage, InstrumentId, MarketUpdate, ProviderError},
        mock::market::MockMarket,
        store::AccountId,
    };

    const NOW: Timestamp = Timestamp::from_unix_ms(1_800_000_000_000);

    struct Still;

    impl Clock for Still {
        fn now(&self) -> Timestamp {
            NOW
        }
    }

    impl Timer for Still {
        fn sleep(&self, _: Duration) -> BoxFuture<'static, ()> {
            Box::pin(async {})
        }
    }

    /// The mock market, except that no candle before a given time can be read, as for a market
    /// younger than the hour or during an outage.
    struct NoHistory(MockMarket);

    #[async_trait]
    impl MarketData for NoHistory {
        fn source(&self) -> DataSource {
            self.0.source()
        }

        async fn instruments(&self) -> Result<Vec<Instrument>, ProviderError> {
            self.0.instruments().await
        }

        async fn candles(
            &self,
            id: &InstrumentId,
            interval: Interval,
            before: Option<Timestamp>,
            limit: u32,
        ) -> Result<Option<Vec<Candle>>, ProviderError> {
            match before {
                Some(_) => Err(ProviderError),
                None => self.0.candles(id, interval, before, limit).await,
            }
        }

        async fn ticker(&self, id: &InstrumentId) -> Result<Option<Ticker>, ProviderError> {
            self.0.ticker(id).await
        }

        async fn funding_history(
            &self,
            id: &InstrumentId,
            start: Timestamp,
            end: Timestamp,
        ) -> Result<Option<FundingPage>, ProviderError> {
            self.0.funding_history(id, start, end).await
        }

        fn updates(
            &self,
            id: &InstrumentId,
            interval: Interval,
        ) -> BoxStream<'static, Result<MarketUpdate, ProviderError>> {
            self.0.updates(id, interval)
        }
    }

    #[tokio::test]
    async fn portfolio_attachments_fail_without_the_portfolio_service() {
        let market = Arc::new(NoHistory(MockMarket::new(Arc::new(Still), Arc::new(Still))));
        let id = InstrumentId::parse("BTC-PERP").unwrap();
        let conversation = Conversation {
            messages: vec![ChatMessage {
                role: ChatRole::User,
                content: "Summarize the market".to_owned(),
            }],
            instrument: market.instrument(&id).await.unwrap().unwrap(),
            interval: Interval::OneHour,
            account: AccountId::new(),
            attachments: vec![AssistantAttachment::Portfolio],
        };
        let events = compose(market, None, NOW, conversation).await;
        let events: Vec<AssistantEvent> = events.into_iter().map(|paced| paced.event).collect();
        let account = events.iter().find_map(|event| match event {
            AssistantEvent::ToolStarted { tool } if tool.name == ToolName::AccountData => {
                Some(tool.id)
            }
            _ => None,
        });
        let finished = events.iter().find_map(|event| match event {
            AssistantEvent::ToolFinished {
                id,
                status,
                summary,
            } if Some(*id) == account => Some((*status, summary.as_str())),
            _ => None,
        });
        assert_eq!(finished, Some((ToolStatus::Failed, ACCOUNT_UNAVAILABLE)));
        assert!(!events.iter().any(|event| matches!(
            event,
            AssistantEvent::Citation { citation } if citation.kind == EvidenceKind::Account
        )));
        let text: String = events
            .iter()
            .filter_map(|event| match event {
                AssistantEvent::Delta { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert!(text.contains("couldn't read what you attached"), "{text}");
        assert!(matches!(events.last(), Some(AssistantEvent::Done {})));
    }

    #[tokio::test]
    async fn a_trade_signal_is_declined_once_before_the_text() {
        let market = Arc::new(MockMarket::new(Arc::new(Still), Arc::new(Still)));
        let id = InstrumentId::parse("BTC-PERP").unwrap();
        let instrument = market.instrument(&id).await.unwrap().unwrap();
        let ask = |question: &str| Conversation {
            messages: vec![ChatMessage {
                role: ChatRole::User,
                content: question.to_owned(),
            }],
            instrument: instrument.clone(),
            interval: Interval::OneHour,
            account: AccountId::new(),
            attachments: Vec::new(),
        };
        let events: Vec<AssistantEvent> =
            compose(market.clone(), None, NOW, ask("Should I buy now?"))
                .await
                .into_iter()
                .map(|paced| paced.event)
                .collect();
        let declined = events
            .iter()
            .position(|event| {
                matches!(
                    event,
                    AssistantEvent::Declined {
                        reason: DeclineReason::TradeSignal
                    }
                )
            })
            .expect("declined");
        let first_text = events
            .iter()
            .position(|event| matches!(event, AssistantEvent::Delta { .. }))
            .expect("text");
        assert!(declined < first_text);
        assert_eq!(
            events
                .iter()
                .filter(|event| matches!(event, AssistantEvent::Declined { .. }))
                .count(),
            1
        );
        let summary = compose(market, None, NOW, ask("Summarize the market")).await;
        assert!(
            !summary
                .iter()
                .any(|paced| matches!(paced.event, AssistantEvent::Declined { .. }))
        );
    }

    #[test]
    fn questions_map_to_topics_and_signals_win() {
        assert_eq!(Topic::of("Should I buy the dip?"), Topic::Signal);
        assert_eq!(Topic::of("Any news on ETH?"), Topic::News);
        assert_eq!(Topic::of("How volatile is it today"), Topic::Volatility);
        assert_eq!(Topic::of("Where is support?"), Topic::Levels);
        assert_eq!(Topic::of("Summarize the market"), Topic::Overview);
        assert_eq!(
            Topic::of("Why is it going up, should I sell?"),
            Topic::Signal
        );
        assert_eq!(Topic::of("Should I go long here?"), Topic::Signal);
        assert_eq!(Topic::of("Where would you set a stop loss?"), Topic::Signal);
        // Words that only contain a signal word are not trade requests.
        assert_eq!(
            Topic::of("How long has BTC been in this range?"),
            Topic::Levels
        );
        assert_eq!(Topic::of("Are buyers stepping in?"), Topic::Overview);
        assert_eq!(Topic::of("Will it move shortly?"), Topic::Overview);
        assert_eq!(Topic::of("Any big headlines today?"), Topic::News);
    }

    #[test]
    fn deltas_keep_every_character() {
        let text = "One two  three\n\nfour five six seven.";
        let parts = deltas(text);
        assert_eq!(parts.concat(), text);
        assert!(parts.len() > 1);
    }

    #[test]
    fn headlines_are_stable_within_a_bucket_and_in_the_past() {
        let now = Timestamp::from_unix_ms(1_800_000_000_000);
        let later = Timestamp::from_unix_ms(1_800_000_000_000 + 1_000);
        assert_eq!(headlines("BTC", now), headlines("BTC", later));
        for (title, published) in headlines("ETH", now) {
            assert!(title.contains("ETH"));
            assert!(published < now);
        }
    }

    #[test]
    fn the_two_headlines_always_differ() {
        for hour in 0..2_000 {
            let now = Timestamp::from_unix_ms(1_800_000_000_000 + hour * 3_600_000);
            let [first, second] = headlines("BTC", now);
            assert_ne!(first.0, second.0, "at hour {hour}");
        }
    }
}
