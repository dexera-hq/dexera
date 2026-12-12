//! Intelligence: news Dexera ingests, the market context it reads or computes beside it
//! (positioning, seasonality, volatility, the calendar), what all of it says about markets, and
//! where it came from ([ADR 0019], [ADR 0020]).
//!
//! A scheduled run fetches each configured source (`source`, one adapter each), reads its items
//! strictly (`rss`), drops those already stored, and passes the new ones through three swappable
//! stages: a `Classifier` (categories), an `ImpactModel` (which tracked markets the item may
//! influence, which way, how much, over what horizon, how surely, and why) and a `Rewriter` (the
//! headline and summary Dexera shows). The first implementation of each is deterministic. What is
//! stored is only what the source's licence allows plus what Dexera derived, with the versions of
//! the stages that derived it (`Provenance`). Everything here is untrusted context: nothing reads
//! it to place, size or allow an order, and it is never a trading signal.
//!
//! The routes read the stored items. The news ingester (`ingest`) runs on its own cron, the
//! positioning (`positioning`) and statistics (`stats`) runs on slots of the market cron, each
//! within a bounded number of fetches, rows and statements a run. The calendar (`calendar`) is
//! derived on read, and the outlook (`outlook`) combines every source per market.
//!
//! [ADR 0019]: ../../../../docs/decisions/0019-news-ingestion.md
//! [ADR 0020]: ../../../../docs/decisions/0020-market-context-sources.md

pub mod cache;
pub mod calendar;
pub mod classify;
pub mod economic;
pub mod fetch;
pub mod funding;
pub mod impact;
pub mod ingest;
pub mod lexicon;
pub mod meetings;
pub mod model;
pub mod numbers;
pub mod outlook;
pub mod positioning;
pub mod rewrite;
pub mod rss;
pub mod slots;
pub mod source;
pub mod sql;
pub mod stats;
pub mod store;
pub mod text;

use std::{
    fmt,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{PathRejection, QueryRejection},
    },
    http::HeaderMap,
};
use serde::{Deserialize, Deserializer, Serialize, de};
use utoipa::{IntoParams, ToSchema};

use self::{
    classify::Classifier,
    economic::EconomicServices,
    funding::FundingServices,
    impact::ImpactModel,
    meetings::MeetingServices,
    outlook::{ContextOutlook, OutlookCache, OutlookModel},
    positioning::PositioningServices,
    rewrite::Rewriter,
    stats::StatsServices,
    store::{ArticleFilter, NewsStore},
};
use crate::{
    AppState, auth,
    clock::{Clock, Span, Timestamp},
    error::{ApiError, ErrorResponse},
    market::InstrumentId,
    schema::{named_schema, string, wire_enum},
};

/// Articles a page holds, at most.
pub const MAX_PAGE: u32 = 50;
/// Articles a page holds when the query does not say.
pub const DEFAULT_PAGE: u32 = 30;
/// Stored articles are deleted after this long, by the daily cron.
pub const RETENTION: Duration = crate::clock::days(90);
/// How long an isolate keeps an overview before reading it again. Every account sees the same
/// one, so the reads it costs do not grow with the people looking.
pub const OVERVIEW_TTL: Duration = Duration::from_secs(60);
/// How long an isolate keeps what a context source read: positioning changes once a week,
/// statistics about once a day.
pub const CONTEXT_TTL: Duration = Duration::from_secs(10 * 60);
/// An overview's buckets are this wide.
pub const OVERVIEW_BUCKET: Duration = Duration::from_secs(60 * 60);
const OVERVIEW_BUCKET_MS: i64 = OVERVIEW_BUCKET.as_millis() as i64;
/// A page or an overview covers at most this long: a day, or a day with a daylight saving shift.
/// With `ingest::MAX_ARTICLES_PER_DAY`, it bounds the rows any read touches.
pub const MAX_SPAN: Duration = Duration::from_secs(25 * 60 * 60);
/// How far ahead of the API's clock a reader's may run: an overview starting this soon is read.
pub const CLOCK_SKEW: Duration = Duration::from_secs(5 * 60);
/// Overviews an isolate keeps at once: a few days people look at.
const CACHED_OVERVIEWS: usize = 8;

wire_enum! {
    /// What a story is about. Dexera's own taxonomy, the same for every source.
    NewsCategory {
        CentralBanks = "central_banks",
        Macro = "macro",
        Crypto = "crypto",
        Regulation = "regulation",
        Commodities = "commodities",
        Equities = "equities",
        Forex = "forex",
        Geopolitics = "geopolitics",
        Technical = "technical",
    }
}

impl NewsCategory {
    /// Its place in `ALL`.
    pub const fn index(self) -> usize {
        self as usize
    }

    /// One bit per category, by declaration order, for storing and filtering a set.
    pub const fn bit(self) -> u32 {
        1 << self.index()
    }

    /// `categories` as bits; 0 when empty. What `news_articles.categories` stores.
    pub fn bits(categories: &[Self]) -> u32 {
        categories
            .iter()
            .fold(0, |bits, category| bits | category.bit())
    }
}

wire_enum! {
    /// A news feed an article comes from (ADR 0019).
    FeedId {
        Investinglive = "investinglive",
        /// Made-up stories for local development and tests.
        Simulated = "simulated",
    }
}

wire_enum! {
    /// A source Dexera reads or computes Intelligence from, as its state is stored (ADR 0019,
    /// ADR 0020). Every feed is one. The page never names one.
    SourceId {
        Investinglive = "investinglive",
        Simulated = "simulated",
        /// The weekly positioning of traders in financial futures (crypto, indices, rates, FX).
        CftcFinancial = "cftc_financial",
        /// The weekly positioning of traders in commodity futures (metals, energy).
        CftcCommodities = "cftc_commodities",
        /// Seasonality and volatility Dexera computes from its own candles.
        Candles = "candles",
        /// Scheduled releases and meetings Dexera keeps, and the expiries it computes.
        Calendar = "calendar",
        /// Hourly funding settlements of Dexera's perpetuals, from the market data provider.
        Funding = "funding",
        /// The European Central Bank's meeting calendar, read from its site.
        Ecb = "ecb",
        /// The Bank of Japan's meeting schedule, read from its site.
        Boj = "boj",
        /// Global economic calendar releases (actual, forecast, previous).
        EconomicCalendar = "economic_calendar",
    }
}

impl From<FeedId> for SourceId {
    fn from(feed: FeedId) -> Self {
        match feed {
            FeedId::Investinglive => Self::Investinglive,
            FeedId::Simulated => Self::Simulated,
        }
    }
}

wire_enum! {
    /// What Dexera keeps and shows of a feed's stories.
    StoredField {
        Headline = "headline",
        Link = "link",
        PublishedAt = "published_at",
        Byline = "byline",
        Section = "section",
    }
}

wire_enum! {
    /// How the latest run of a source went.
    SourceStatus {
        /// Not run yet.
        Waiting = "waiting",
        /// Read, with or without new items.
        Fresh = "fresh",
        /// Read, but some of its rows failed their checks and were left out.
        Partial = "partial",
        /// The source said nothing changed, or nothing was due.
        Unchanged = "unchanged",
        /// No answer in time, or no connection.
        Unreachable = "unreachable",
        /// It answered with an error status.
        Rejected = "rejected",
        /// Its document was not a feed Dexera can read.
        Malformed = "malformed",
        /// Its document was larger than Dexera reads.
        Oversized = "oversized",
    }
}

impl SourceStatus {
    /// Whether the run read the source, or would have: what resets its failures.
    pub const fn is_healthy(self) -> bool {
        matches!(
            self,
            Self::Waiting | Self::Fresh | Self::Partial | Self::Unchanged
        )
    }
}

wire_enum! {
    /// Which way an item's wording leans for a market.
    ImpactDirection {
        Up = "up",
        Down = "down",
        Mixed = "mixed",
        Unclear = "unclear",
    }
}

wire_enum! {
    ImpactStrength {
        Low = "low",
        Medium = "medium",
        High = "high",
    }
}

impl ImpactStrength {
    /// The heaviest `weight`, the strongest's.
    pub const MAX_WEIGHT: i32 = Self::High.weight();

    /// 1 to 3, for weighing.
    pub const fn weight(self) -> i32 {
        match self {
            Self::Low => 1,
            Self::Medium => 2,
            Self::High => 3,
        }
    }

    /// `weight`, signed by `direction`: up adds, down takes away, mixed and unclear count 0.
    pub const fn signed(self, direction: ImpactDirection) -> i32 {
        match direction {
            ImpactDirection::Up => self.weight(),
            ImpactDirection::Down => -self.weight(),
            ImpactDirection::Mixed | ImpactDirection::Unclear => 0,
        }
    }
}

wire_enum! {
    /// How long such a story usually takes to play out.
    ImpactHorizon {
        Intraday = "intraday",
        Days = "days",
        Weeks = "weeks",
    }
}

wire_enum! {
    /// Why a market was linked to an item.
    ImpactChannel {
        /// The item names it.
        Mention = "mention",
        /// Rate language moves risk assets and gold.
        MonetaryPolicy = "monetary_policy",
        /// Conflict language moves risk assets one way and gold the other.
        RiskSentiment = "risk_sentiment",
    }
}

wire_enum! {
    /// Where an evidence term was found.
    EvidencePlace {
        Headline = "headline",
        Body = "body",
    }
}

/// A stored item's id: 32 lowercase hex digits, from its source and guid (`source::article_id`).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(transparent)]
pub struct ArticleId(String);

impl ArticleId {
    pub const LEN: usize = 32;

    pub fn parse(value: &str) -> Option<Self> {
        (value.len() == Self::LEN
            && value
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')))
        .then(|| Self(value.to_owned()))
    }

    pub fn from_digest(bytes: &[u8]) -> Self {
        Self(hex::encode(bytes))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The pattern of its digits, without anchors, for the contract.
    fn pattern() -> String {
        format!("[0-9a-f]{{{}}}", Self::LEN)
    }
}

impl fmt::Display for ArticleId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for ArticleId {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        Self::parse(&value).ok_or_else(|| de::Error::custom("invalid article id"))
    }
}

named_schema!(
    ArticleId,
    string()
        .pattern(Some(format!("^{}$", ArticleId::pattern())))
        .examples(["3f2a9c4e1b7d8a6f0e5c2b1a9d8c7e6f"])
);

/// Where the next page starts: the last article's time and id, as `<ms>.<id>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewsCursor {
    pub published_at: Timestamp,
    pub id: ArticleId,
}

impl NewsCursor {
    /// Where the page after `last` starts.
    pub fn after(last: &NewsArticle) -> Self {
        Self {
            published_at: last.published_at_ms,
            id: last.id.clone(),
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        let (time, id) = value.split_once('.')?;
        let time: i64 = time.parse().ok().filter(|time: &i64| *time >= 0)?;
        Some(Self {
            published_at: Timestamp::from_unix_ms(time),
            id: ArticleId::parse(id)?,
        })
    }
}

impl Serialize for NewsCursor {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&format!("{}.{}", self.published_at.unix_ms(), self.id))
    }
}

impl<'de> Deserialize<'de> for NewsCursor {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        Self::parse(&value).ok_or_else(|| de::Error::custom("invalid cursor"))
    }
}

named_schema!(
    NewsCursor,
    string()
        .pattern(Some(format!("^[0-9]{{1,16}}\\.{}$", ArticleId::pattern())))
        .description(Some("Where the next page starts; pass it back as `before`"))
);

/// A set of `$item`s in a query, each written by `$parse`'s inverse, comma separated, each once.
macro_rules! comma_set {
    ($(#[$meta:meta])* $name:ident, $item:ty, $parse:expr) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Default, PartialEq, Eq)]
        pub struct $name(Vec<$item>);

        impl $name {
            pub fn parse(value: &str) -> Option<Self> {
                let mut items: Vec<$item> = Vec::new();
                for part in value.split(',') {
                    let item = $parse(part)?;
                    if items.contains(&item) {
                        return None;
                    }
                    items.push(item);
                }
                Some(Self(items))
            }

            /// In the order the query named them; empty for none.
            pub fn items(&self) -> &[$item] {
                &self.0
            }
        }

        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                let value = String::deserialize(deserializer)?;
                Self::parse(&value)
                    .ok_or_else(|| de::Error::custom(concat!("invalid ", stringify!($name))))
            }
        }
    };
}

/// `^item(,item)*$` for the contract.
fn comma_pattern(item: &str) -> String {
    format!("^{item}(,{item})*$")
}

comma_set!(
    /// Categories in a query, by wire name.
    CategorySet,
    NewsCategory,
    NewsCategory::parse
);

impl CategorySet {
    /// The set as bits (`NewsCategory::bits`); 0 when empty.
    pub fn bits(&self) -> u32 {
        NewsCategory::bits(&self.0)
    }
}

named_schema!(CategorySet, {
    let names = NewsCategory::ALL
        .iter()
        .map(|category| category.as_str())
        .collect::<Vec<_>>()
        .join("|");
    string()
        .pattern(Some(comma_pattern(&format!("({names})"))))
        .description(Some(
            "Category names, comma separated; an article in any of them matches",
        ))
});

comma_set!(
    /// Tracked markets in a query (`lexicon::TRACKED`), by instrument id.
    MarketSet,
    InstrumentId,
    |id: &str| InstrumentId::parse(id).filter(lexicon::is_tracked)
);

named_schema!(
    MarketSet,
    string()
        .pattern(Some(comma_pattern(&InstrumentId::perpetual_pattern())))
        .description(Some(
            "Tracked markets (`news_markets`), comma separated; an article that may influence any of them matches"
        ))
);

/// A term that tied an item to a market, from Dexera's dictionary, and where it was found.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct ImpactEvidence {
    pub term: String,
    pub place: EvidencePlace,
}

/// How an item may influence one market. Context, not a signal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct MarketImpact {
    pub instrument: InstrumentId,
    pub channel: ImpactChannel,
    pub direction: ImpactDirection,
    pub strength: ImpactStrength,
    pub horizon: ImpactHorizon,
    /// 0 to 100. A keyword model never says more than 70.
    #[schema(minimum = 0, maximum = 100)]
    pub confidence: u8,
    pub evidence: Vec<ImpactEvidence>,
}

/// What made an article: the source's licence and the versions of Dexera's stages.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct Provenance {
    pub classifier: String,
    pub rewriter: String,
    pub impact_model: String,
    /// What the source's licence lets Dexera keep; nothing else of the source is stored.
    pub stored: Vec<StoredField>,
}

/// A story, as Dexera keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct NewsArticle {
    pub id: ArticleId,
    pub source: FeedId,
    /// The story's page at its source, always `https` on the source's own host.
    pub url: String,
    /// The source's headline, tidied by the rewriter.
    pub headline: String,
    /// Written by Dexera from its own classification and impact, never from the story's text.
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    /// The source's own section, as it names it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    pub published_at_ms: Timestamp,
    pub ingested_at_ms: Timestamp,
    /// The first is the main one.
    pub categories: Vec<NewsCategory>,
    pub impacts: Vec<MarketImpact>,
    /// The dictionary terms that decided the categories.
    pub terms: Vec<String>,
    pub provenance: Provenance,
}

/// A page of articles, newest first.
#[derive(Debug, Serialize, ToSchema)]
pub struct NewsPage {
    pub articles: Vec<NewsArticle>,
    /// Absent on the last page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<NewsCursor>,
}

/// One bucket of a market's or category's timeline.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, ToSchema)]
pub struct PulseBucket {
    pub articles: u32,
    /// Strength-weighted up minus down (1 to 3 each); mixed and unclear count as articles only.
    pub net: i32,
}

/// What the news said about one market over a span: the stories and which way they lean.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, ToSchema)]
pub struct ImpactTally {
    pub articles: u32,
    pub up: u32,
    pub down: u32,
    /// Mixed or unclear.
    pub mixed: u32,
    /// Strength-weighted up minus down (1 to 3 each).
    pub net: i32,
}

impl ImpactTally {
    /// Counts one story's impact.
    pub fn count(&mut self, direction: ImpactDirection, strength: ImpactStrength) {
        match direction {
            ImpactDirection::Up => self.up += 1,
            ImpactDirection::Down => self.down += 1,
            ImpactDirection::Mixed | ImpactDirection::Unclear => self.mixed += 1,
        }
        self.articles += 1;
        self.net += strength.signed(direction);
    }
}

/// How news touched one market over the window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct MarketPulse {
    pub instrument: InstrumentId,
    pub tally: ImpactTally,
    /// Oldest first, one per `bucket_ms`.
    pub buckets: Vec<PulseBucket>,
}

impl MarketPulse {
    /// No news yet over `span`.
    pub fn empty(instrument: InstrumentId, span: NewsSpan) -> Self {
        Self {
            instrument,
            tally: ImpactTally::default(),
            buckets: vec![PulseBucket::default(); span.buckets()],
        }
    }

    /// Counts one impact in bucket `index`.
    pub fn count(&mut self, index: usize, direction: ImpactDirection, strength: ImpactStrength) {
        self.tally.count(direction, strength);
        if let Some(bucket) = self.buckets.get_mut(index) {
            bucket.articles += 1;
            bucket.net += strength.signed(direction);
        }
    }
}

/// How many stories a category had over the window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct TopicPulse {
    pub category: NewsCategory,
    pub articles: u32,
    /// Oldest first, one per `bucket_ms`.
    pub buckets: Vec<u32>,
}

/// News over a span of at most a day: every tracked market and every category, in their declared
/// orders, an hour a bucket.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct NewsOverview {
    pub start_ms: Timestamp,
    pub end_ms: Timestamp,
    #[schema(minimum = 1)]
    pub bucket_ms: u64,
    pub markets: Vec<MarketPulse>,
    pub topics: Vec<TopicPulse>,
    /// Stories in any topic, each once however many it is in, oldest first, one per `bucket_ms`.
    pub stories: Vec<u32>,
    /// When the overview was read; it may be up to a minute old.
    pub read_at_ms: Timestamp,
}

/// The three stages every new item goes through, and the models that may improve on the
/// classifier and the rewriter (ADR 0029). Without models, the deterministic stages decide alone.
#[derive(Clone)]
pub struct Pipeline {
    pub classifier: Arc<dyn Classifier>,
    pub impact: Arc<dyn ImpactModel>,
    pub rewriter: Arc<dyn Rewriter>,
    pub models: Option<Arc<model::ModelStages>>,
}

impl Pipeline {
    /// The deterministic stages: keywords, the lexicon and normalization.
    pub fn deterministic() -> Self {
        Self {
            classifier: Arc::new(classify::KeywordClassifier),
            impact: Arc::new(impact::LexiconImpact),
            rewriter: Arc::new(rewrite::NormalizingRewriter),
            models: None,
        }
    }

    /// The deterministic stages, with `models` trying first where they are configured.
    #[must_use]
    pub fn with_models(mut self, models: Option<Arc<model::ModelStages>>) -> Self {
        self.models = models;
        self
    }
}

/// What the routes serve from: each source's store, where it is configured, and the clock.
pub struct IntelligenceServices {
    pub clock: Arc<dyn Clock>,
    news: Option<Arc<dyn NewsStore>>,
    positioning: Option<PositioningServices>,
    stats: Option<StatsServices>,
    funding: Option<FundingServices>,
    meetings: Option<MeetingServices>,
    economic: Option<EconomicServices>,
    overviews: OverviewCache,
    outlook_model: Arc<dyn OutlookModel>,
    outlook: OutlookCache,
}

impl IntelligenceServices {
    /// No source yet: the calendar alone. Each `with_` adds one.
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self {
            clock,
            news: None,
            positioning: None,
            stats: None,
            funding: None,
            meetings: None,
            economic: None,
            overviews: OverviewCache::default(),
            outlook_model: Arc::new(ContextOutlook),
            outlook: OutlookCache::default(),
        }
    }

    /// Reads outlooks with `model` instead of `ContextOutlook`.
    #[must_use]
    pub fn with_outlook_model(mut self, model: Arc<dyn OutlookModel>) -> Self {
        self.outlook_model = model;
        self
    }

    #[must_use]
    pub fn with_news(mut self, store: Arc<dyn NewsStore>) -> Self {
        self.news = Some(store);
        self
    }

    #[must_use]
    pub fn with_positioning(
        mut self,
        store: Arc<dyn positioning::store::PositioningStore>,
    ) -> Self {
        self.positioning = Some(PositioningServices::new(store));
        self
    }

    #[must_use]
    pub fn with_stats(mut self, store: Arc<dyn stats::store::StatsStore>) -> Self {
        self.stats = Some(StatsServices::new(store));
        self
    }

    #[must_use]
    pub fn with_funding(mut self, store: Arc<dyn funding::store::FundingStore>) -> Self {
        self.funding = Some(FundingServices::new(store));
        self
    }

    #[must_use]
    pub fn with_meetings(mut self, store: Arc<dyn meetings::store::MeetingStore>) -> Self {
        self.meetings = Some(MeetingServices::new(store));
        self
    }

    #[must_use]
    pub fn with_economic(mut self, economic: EconomicServices) -> Self {
        self.economic = Some(economic);
        self
    }

    pub fn funding(&self) -> Result<&FundingServices, ApiError> {
        self.funding.as_ref().ok_or(ApiError::ContextUnavailable)
    }

    /// The banks' meetings read from their sites, where configured.
    pub fn meetings(&self) -> Option<&MeetingServices> {
        self.meetings.as_ref()
    }

    /// Global economic calendar releases, where configured.
    pub fn economic(&self) -> Option<&EconomicServices> {
        self.economic.as_ref()
    }

    /// Stored news, or 503 where no news source is configured.
    pub fn news(&self) -> Result<&dyn NewsStore, ApiError> {
        self.news.as_deref().ok_or(ApiError::NewsUnavailable)
    }

    pub fn positioning(&self) -> Result<&PositioningServices, ApiError> {
        self.positioning
            .as_ref()
            .ok_or(ApiError::ContextUnavailable)
    }

    pub fn stats(&self) -> Result<&StatsServices, ApiError> {
        self.stats.as_ref().ok_or(ApiError::ContextUnavailable)
    }

    pub fn outlook_model(&self) -> &dyn OutlookModel {
        &*self.outlook_model
    }
}

/// The latest overviews an isolate read, by span, each for `OVERVIEW_TTL`, at most
/// `CACHED_OVERVIEWS` of them.
#[derive(Default)]
struct OverviewCache(Mutex<Vec<(NewsSpan, Timestamp, NewsOverview)>>);

impl OverviewCache {
    fn entries(&self) -> MutexGuard<'_, Vec<(NewsSpan, Timestamp, NewsOverview)>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The overview of `span`, if one was read less than `OVERVIEW_TTL` before `now`.
    fn fresh(&self, span: NewsSpan, now: Timestamp) -> Option<NewsOverview> {
        self.entries()
            .iter()
            .find(|(cached, at, _)| *cached == span && now < *at + OVERVIEW_TTL)
            .map(|(.., overview)| overview.clone())
    }

    /// Keeps `overview` of `span`, read at `now`, in place of stale ones and the oldest.
    fn keep(&self, span: NewsSpan, now: Timestamp, overview: NewsOverview) {
        let mut entries = self.entries();
        entries.retain(|(cached, at, _)| *cached != span && now < *at + OVERVIEW_TTL);
        if entries.len() >= CACHED_OVERVIEWS {
            entries.remove(0);
        }
        entries.push((span, now, overview));
    }
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct NewsQuery {
    /// Only articles in any of these categories.
    #[param(value_type = Option<CategorySet>)]
    categories: Option<CategorySet>,
    /// Only articles that may influence any of these markets.
    #[param(value_type = Option<MarketSet>)]
    markets: Option<MarketSet>,
    source: Option<FeedId>,
    /// Only articles published at or after this time.
    since_ms: Timestamp,
    /// Only articles published before this time, after `since_ms` and at most 25 hours later.
    until_ms: Timestamp,
    /// The `next` of the previous page.
    #[param(value_type = Option<NewsCursor>)]
    before: Option<NewsCursor>,
    // Utoipa takes literal limits; a test holds them to the constants.
    #[param(minimum = 1, maximum = 50, default = 30)]
    limit: Option<u32>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct OverviewQuery {
    /// The start of the span, such as midnight where the reader is.
    start_ms: Timestamp,
    /// Its end, after the start and at most 25 hours later.
    end_ms: Timestamp,
}

/// The span a page or an overview covers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NewsSpan {
    pub start: Timestamp,
    pub end: Timestamp,
}

impl NewsSpan {
    /// A span that ends after it starts and lasts at most `MAX_SPAN`.
    pub fn new(start: Timestamp, end: Timestamp) -> Option<Self> {
        let span = Span::new(start, end).filter(|span| span.length() <= MAX_SPAN)?;
        Some(Self {
            start: span.start,
            end: span.end,
        })
    }

    /// Hours it covers, the last one possibly partial.
    pub fn buckets(self) -> usize {
        let length = self.end.unix_ms() - self.start.unix_ms();
        usize::try_from((length + OVERVIEW_BUCKET_MS - 1) / OVERVIEW_BUCKET_MS).unwrap_or(0)
    }

    /// The hour `at` falls in, if it is inside the span.
    pub fn bucket_of(self, at: Timestamp) -> Option<usize> {
        (self.start..self.end).contains(&at).then(|| {
            usize::try_from((at.unix_ms() - self.start.unix_ms()) / OVERVIEW_BUCKET_MS).unwrap_or(0)
        })
    }
}

/// Lists stored articles, newest first.
#[utoipa::path(
    get,
    path = "/v1/intelligence/articles",
    tag = "intelligence",
    security(("session" = [])),
    params(NewsQuery),
    responses(
        (status = 200, description = "A page of articles", body = NewsPage),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "News is not configured or cannot be read", body = ErrorResponse)
    )
)]
pub async fn list_articles(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<NewsQuery>, QueryRejection>,
) -> Result<Json<NewsPage>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let limit = query.limit.unwrap_or(DEFAULT_PAGE);
    if !(1..=MAX_PAGE).contains(&limit) {
        return Err(ApiError::InvalidRequest);
    }
    // A bounded span keeps every page's reads bounded, whichever index serves it.
    let span = NewsSpan::new(query.since_ms, query.until_ms).ok_or(ApiError::InvalidRequest)?;
    let services = state.intelligence()?;
    let filter = ArticleFilter {
        categories: query.categories.unwrap_or_default(),
        markets: query.markets.unwrap_or_default(),
        source: query.source,
        span,
        before: query.before,
    };
    // One more than the page says whether another follows.
    let mut articles = services
        .news()?
        .articles(&filter, limit + 1)
        .await
        .map_err(|_| ApiError::NewsUnavailable)?;
    let next = if articles.len() > limit as usize {
        articles.truncate(limit as usize);
        articles.last().map(NewsCursor::after)
    } else {
        None
    };
    Ok(Json(NewsPage { articles, next }))
}

/// One stored article.
#[utoipa::path(
    get,
    path = "/v1/intelligence/articles/{article}",
    tag = "intelligence",
    security(("session" = [])),
    params(("article" = ArticleId, Path, description = "The article's id")),
    responses(
        (status = 200, description = "The article", body = NewsArticle),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such article, or it expired", body = ErrorResponse),
        (status = 503, description = "News is not configured or cannot be read", body = ErrorResponse)
    )
)]
pub async fn get_article(
    State(state): State<AppState>,
    headers: HeaderMap,
    article: Result<Path<String>, PathRejection>,
) -> Result<Json<NewsArticle>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let Path(article) = article.map_err(|_| ApiError::UnknownArticle)?;
    let article = ArticleId::parse(&article).ok_or(ApiError::UnknownArticle)?;
    let services = state.intelligence()?;
    services
        .news()?
        .article(&article)
        .await
        .map_err(|_| ApiError::NewsUnavailable)?
        .map(Json)
        .ok_or(ApiError::UnknownArticle)
}

/// Every tracked market and category over a span of at most a day, an hour a bucket: how much news
/// touched each and which way it leaned. Read at most once a minute per isolate and span.
#[utoipa::path(
    get,
    path = "/v1/intelligence/overview",
    tag = "intelligence",
    security(("session" = [])),
    params(OverviewQuery),
    responses(
        (status = 200, description = "The overview", body = NewsOverview),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "News is not configured or cannot be read", body = ErrorResponse)
    )
)]
pub async fn overview(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<OverviewQuery>, QueryRejection>,
) -> Result<Json<NewsOverview>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let window = NewsSpan::new(query.start_ms, query.end_ms).ok_or(ApiError::InvalidRequest)?;
    let services = state.intelligence()?;
    let now = services.clock.now();
    if window.start > now + CLOCK_SKEW {
        return Err(ApiError::InvalidRequest);
    }
    if let Some(overview) = services.overviews.fresh(window, now) {
        return Ok(Json(overview));
    }
    let overview = store::overview(services.news()?, window, now)
        .await
        .map_err(|_| ApiError::NewsUnavailable)?;
    services.overviews.keep(window, now, overview.clone());
    Ok(Json(overview))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursors_and_category_sets_read_back() {
        let id = "0123456789abcdef0123456789abcdef";
        let cursor = NewsCursor::parse(&format!("1700000000000.{id}")).unwrap();
        assert_eq!(cursor.published_at.unix_ms(), 1_700_000_000_000);
        assert_eq!(
            serde_json::to_value(&cursor).unwrap(),
            format!("1700000000000.{id}")
        );
        for bad in [
            "",
            "1.",
            ".abc",
            "-1.0123456789abcdef0123456789abcdef",
            "1.0123456789ABCDEF0123456789abcdef",
        ] {
            assert!(NewsCursor::parse(bad).is_none(), "{bad}");
        }
        let set = CategorySet::parse("crypto,macro").unwrap();
        assert_eq!(
            set.bits(),
            NewsCategory::Crypto.bit() | NewsCategory::Macro.bit()
        );
        for bad in ["", "crypto,", "crypto,crypto", "news"] {
            assert!(CategorySet::parse(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn spans_last_at_most_a_day_in_hours() {
        let at = |hours: f64| Timestamp::from_unix_ms((hours * 3_600_000.0) as i64);
        assert_eq!(NewsSpan::new(at(0.0), at(24.0)).unwrap().buckets(), 24);
        // A day that gains or loses an hour.
        assert_eq!(NewsSpan::new(at(0.0), at(25.0)).unwrap().buckets(), 25);
        assert_eq!(NewsSpan::new(at(0.0), at(23.0)).unwrap().buckets(), 23);
        assert_eq!(NewsSpan::new(at(0.0), at(0.5)).unwrap().buckets(), 1);
        for (start, end) in [(0.0, 0.0), (1.0, 0.0), (0.0, 25.5)] {
            assert!(NewsSpan::new(at(start), at(end)).is_none());
        }
    }

    /// Utoipa needs literal limits, so the contract is checked against the constants here.
    #[test]
    fn the_contract_states_the_page_limits() {
        let document = serde_json::to_value(crate::openapi()).unwrap();
        let limit = document["paths"]["/v1/intelligence/articles"]["get"]["parameters"]
            .as_array()
            .unwrap()
            .iter()
            .find(|parameter| parameter["name"] == "limit")
            .unwrap();
        assert_eq!(limit["schema"]["minimum"], 1);
        assert_eq!(limit["schema"]["maximum"], MAX_PAGE);
        assert_eq!(limit["schema"]["default"], DEFAULT_PAGE);
    }
}
