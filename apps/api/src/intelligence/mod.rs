//! Intelligence: news Dexera ingests, what it says about markets, and where it came from
//! ([ADR 0019]).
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
//! The routes read the stored items. The ingester (`ingest`) runs on its own cron, within a bounded
//! number of fetches, rows and statements a run.
//!
//! [ADR 0019]: ../../../../docs/decisions/0019-news-ingestion.md

pub mod classify;
pub mod impact;
pub mod ingest;
pub mod lexicon;
pub mod rewrite;
pub mod rss;
pub mod source;
pub mod sql;
pub mod store;
pub mod text;

use std::{
    fmt,
    sync::{Arc, Mutex, PoisonError},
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
    impact::ImpactModel,
    rewrite::Rewriter,
    source::SourceDescriptor,
    store::{ArticleFilter, NewsStore},
};
use crate::{
    AppState, auth,
    clock::{Clock, DAY, Timestamp},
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
    /// One bit per category, by declaration order, for storing and filtering a set.
    pub const fn bit(self) -> u32 {
        1 << self as u32
    }

    /// `categories` as bits; 0 when empty. What `news_articles.categories` stores.
    pub fn bits(categories: &[Self]) -> u32 {
        categories
            .iter()
            .fold(0, |bits, category| bits | category.bit())
    }
}

wire_enum! {
    /// A source of news Dexera ingests.
    NewsSourceId {
        Investinglive = "investinglive",
        /// Made-up stories for local development and tests.
        Simulated = "simulated",
    }
}

wire_enum! {
    /// How a source delivers. More kinds come with their first adapter (ADR 0019).
    SourceKind {
        Rss = "rss",
    }
}

wire_enum! {
    /// What Dexera keeps and shows of a source's items.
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
    NewsSourceStatus {
        /// Not run yet.
        Waiting = "waiting",
        /// Read, with or without new stories.
        Fresh = "fresh",
        /// The source said nothing changed.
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

impl NewsSourceStatus {
    /// Whether the run read the source, or would have: what resets its failures.
    pub const fn is_healthy(self) -> bool {
        matches!(self, Self::Waiting | Self::Fresh | Self::Unchanged)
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
    /// 1 to 3, for weighing.
    pub const fn weight(self) -> i32 {
        match self {
            Self::Low => 1,
            Self::Medium => 2,
            Self::High => 3,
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

wire_enum! {
    /// The span an overview covers, and its buckets.
    NewsWindow {
        /// The last 24 hours, in hours.
        Day = "day",
        /// The last 7 days, in six-hour buckets.
        Week = "week",
    }
}

impl NewsWindow {
    pub const fn span(self) -> Duration {
        match self {
            Self::Day => DAY,
            Self::Week => crate::clock::days(7),
        }
    }

    pub const fn bucket(self) -> Duration {
        match self {
            Self::Day => Duration::from_secs(60 * 60),
            Self::Week => Duration::from_secs(6 * 60 * 60),
        }
    }

    pub const fn buckets(self) -> usize {
        (self.span().as_secs() / self.bucket().as_secs()) as usize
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

/// A set of categories in a query: their wire names, comma separated, each once.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CategorySet(Vec<NewsCategory>);

impl CategorySet {
    pub fn parse(value: &str) -> Option<Self> {
        let mut categories = Vec::new();
        for name in value.split(',') {
            let category = NewsCategory::parse(name)?;
            if categories.contains(&category) {
                return None;
            }
            categories.push(category);
        }
        Some(Self(categories))
    }

    pub fn categories(&self) -> &[NewsCategory] {
        &self.0
    }

    /// The set as bits (`NewsCategory::bits`); 0 when empty.
    pub fn bits(&self) -> u32 {
        NewsCategory::bits(&self.0)
    }
}

impl<'de> Deserialize<'de> for CategorySet {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        Self::parse(&value).ok_or_else(|| de::Error::custom("invalid categories"))
    }
}

named_schema!(CategorySet, {
    let names = NewsCategory::ALL
        .iter()
        .map(|category| category.as_str())
        .collect::<Vec<_>>()
        .join("|");
    string()
        .pattern(Some(format!("^({names})(,({names}))*$")))
        .description(Some(
            "Category names, comma separated; an article in any of them matches",
        ))
});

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
    pub source: NewsSourceId,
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

/// How news touched one market over the window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct MarketPulse {
    pub instrument: InstrumentId,
    pub articles: u32,
    pub up: u32,
    pub down: u32,
    pub mixed: u32,
    /// Strength-weighted up minus down over the window.
    pub net: i32,
    /// Oldest first, one per `bucket_ms`.
    pub buckets: Vec<PulseBucket>,
}

/// How many stories a category had over the window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct TopicPulse {
    pub category: NewsCategory,
    pub articles: u32,
    /// Oldest first, one per `bucket_ms`.
    pub buckets: Vec<u32>,
}

/// News over a window: every tracked market and every category, in their declared orders.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct NewsOverview {
    pub window: NewsWindow,
    pub start_ms: Timestamp,
    pub end_ms: Timestamp,
    #[schema(minimum = 1)]
    pub bucket_ms: u64,
    pub markets: Vec<MarketPulse>,
    pub topics: Vec<TopicPulse>,
    /// When the overview was read; it may be up to a minute old.
    pub read_at_ms: Timestamp,
}

/// What a source's licence lets Dexera do.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SourceLicence {
    pub stored: Vec<StoredField>,
    /// Whether a model may rewrite its text. False until the publisher agrees in writing.
    pub rewriting: bool,
    pub terms_url: String,
    pub note: String,
}

/// A source and how its latest run went.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct NewsSourceView {
    pub id: NewsSourceId,
    pub name: String,
    pub kind: SourceKind,
    pub home_url: String,
    /// How often it is read.
    pub cadence_seconds: u64,
    pub licence: SourceLicence,
    pub status: NewsSourceStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checked_at_ms: Option<Timestamp>,
    /// The last run that read new stories.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub changed_at_ms: Option<Timestamp>,
    /// Runs that failed in a row.
    pub failures: u32,
    /// Its stories published in the last 24 hours.
    pub articles_day: u32,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct NewsSources {
    pub sources: Vec<NewsSourceView>,
}

/// The three stages every new item goes through.
#[derive(Clone)]
pub struct Pipeline {
    pub classifier: Arc<dyn Classifier>,
    pub impact: Arc<dyn ImpactModel>,
    pub rewriter: Arc<dyn Rewriter>,
}

impl Pipeline {
    /// The deterministic stages: keywords, the lexicon and normalization.
    pub fn deterministic() -> Self {
        Self {
            classifier: Arc::new(classify::KeywordClassifier),
            impact: Arc::new(impact::LexiconImpact),
            rewriter: Arc::new(rewrite::NormalizingRewriter),
        }
    }
}

/// What the routes serve from: the store, the sources this deployment reads and the clock.
pub struct IntelligenceServices {
    pub store: Arc<dyn NewsStore>,
    pub sources: Vec<&'static SourceDescriptor>,
    pub clock: Arc<dyn Clock>,
    /// The latest overview of each window, while it is fresh.
    overviews: Mutex<Vec<(NewsWindow, Timestamp, NewsOverview)>>,
}

impl IntelligenceServices {
    pub fn new(
        store: Arc<dyn NewsStore>,
        sources: Vec<&'static SourceDescriptor>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            store,
            sources,
            clock,
            overviews: Mutex::new(Vec::new()),
        }
    }
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct NewsQuery {
    /// Only articles in any of these categories.
    #[param(value_type = Option<CategorySet>)]
    categories: Option<CategorySet>,
    /// Only articles that may influence this market.
    market: Option<InstrumentId>,
    source: Option<NewsSourceId>,
    /// Only articles published at or after this time.
    since_ms: Option<Timestamp>,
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
    window: Option<NewsWindow>,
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
    let services = state.intelligence()?;
    let filter = ArticleFilter {
        categories: query.categories.unwrap_or_default(),
        market: query.market,
        source: query.source,
        since: query.since_ms.unwrap_or(Timestamp::from_unix_ms(0)),
        before: query.before,
    };
    // One more than the page says whether another follows.
    let mut articles = services
        .store
        .articles(&filter, limit + 1)
        .await
        .map_err(|_| ApiError::NewsUnavailable)?;
    let next = (articles.len() > limit as usize).then(|| {
        articles.truncate(limit as usize);
        articles.last().map(|last| NewsCursor {
            published_at: last.published_at_ms,
            id: last.id.clone(),
        })
    });
    Ok(Json(NewsPage {
        articles,
        next: next.flatten(),
    }))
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
        .store
        .article(&article)
        .await
        .map_err(|_| ApiError::NewsUnavailable)?
        .map(Json)
        .ok_or(ApiError::UnknownArticle)
}

/// Every tracked market and category over a window, bucketed: how much news touched each and
/// which way it leaned. Read at most once a minute per isolate.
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
    let window = query.window.unwrap_or(NewsWindow::Day);
    let services = state.intelligence()?;
    let now = services.clock.now();
    {
        let cached = services
            .overviews
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some((_, _, overview)) = cached
            .iter()
            .find(|(cached, at, _)| *cached == window && now < *at + OVERVIEW_TTL)
        {
            return Ok(Json(overview.clone()));
        }
    }
    let overview = store::overview(&*services.store, window, now)
        .await
        .map_err(|_| ApiError::NewsUnavailable)?;
    let mut cached = services
        .overviews
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    cached.retain(|(cached, ..)| *cached != window);
    cached.push((window, now, overview.clone()));
    Ok(Json(overview))
}

/// The sources this deployment reads, their licences and how their latest runs went.
#[utoipa::path(
    get,
    path = "/v1/intelligence/sources",
    tag = "intelligence",
    security(("session" = [])),
    responses(
        (status = 200, description = "The sources", body = NewsSources),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "News is not configured or cannot be read", body = ErrorResponse)
    )
)]
pub async fn list_sources(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<NewsSources>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let services = state.intelligence()?;
    let now = services.clock.now();
    let states = services
        .store
        .sources(now - DAY)
        .await
        .map_err(|_| ApiError::NewsUnavailable)?;
    let sources = services
        .sources
        .iter()
        .map(|descriptor| {
            let state = states.iter().find(|state| state.source == descriptor.id);
            NewsSourceView {
                id: descriptor.id,
                name: descriptor.name.to_owned(),
                kind: descriptor.kind,
                home_url: descriptor.home_url.to_owned(),
                cadence_seconds: descriptor.cadence.as_secs(),
                licence: SourceLicence {
                    stored: descriptor.licence.stores.to_vec(),
                    rewriting: descriptor.licence.rewriting,
                    terms_url: descriptor.licence.terms_url.to_owned(),
                    note: descriptor.licence.note.to_owned(),
                },
                status: state.map_or(NewsSourceStatus::Waiting, |state| state.status),
                checked_at_ms: state.and_then(|state| state.checked_at),
                changed_at_ms: state.and_then(|state| state.changed_at),
                failures: state.map_or(0, |state| state.failures),
                articles_day: state.map_or(0, |state| state.articles_day),
            }
        })
        .collect();
    Ok(Json(NewsSources { sources }))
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
    fn windows_divide_into_whole_buckets() {
        for window in NewsWindow::ALL {
            assert_eq!(window.span().as_secs() % window.bucket().as_secs(), 0);
        }
        assert_eq!(NewsWindow::Day.buckets(), 24);
        assert_eq!(NewsWindow::Week.buckets(), 28);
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
