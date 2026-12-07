//! The `NewsStore` port, its records and an in-memory adapter for tests. The D1 adapter lives in
//! `worker_entry`, in the market database (`MARKET_DB`), with the statements in `sql`.

use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
};

use async_trait::async_trait;

use super::{
    ArticleId, CategorySet, ImpactDirection, ImpactStrength, MarketPulse, MarketSet, NewsArticle,
    NewsCategory, NewsCursor, NewsOverview, NewsSourceId, NewsSourceStatus, OVERVIEW_BUCKET,
    OverviewSpan, TopicPulse, lexicon::TRACKED,
};
use crate::{
    clock::Timestamp,
    market::InstrumentId,
    store::{StoreError, StoreResult},
};

/// Impact or topic rows one overview reads, at most: far more than a busy day of news.
pub const MAX_OVERVIEW_ROWS: u32 = 6_000;

/// What the ingester keeps about a source between runs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceState {
    pub source: NewsSourceId,
    pub status: NewsSourceStatus,
    /// The validators of the last document read, sent back so an unchanged feed costs nothing.
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub checked_at: Option<Timestamp>,
    pub changed_at: Option<Timestamp>,
    /// Runs that failed in a row.
    pub failures: u32,
    /// The UTC day (`Timestamp::day`) `day_articles` counts.
    pub day: i64,
    /// Articles stored on `day`, which `ingest::MAX_ARTICLES_PER_DAY` caps.
    pub day_articles: u32,
}

impl SourceState {
    pub fn new(source: NewsSourceId) -> Self {
        Self {
            source,
            status: NewsSourceStatus::Waiting,
            etag: None,
            last_modified: None,
            checked_at: None,
            changed_at: None,
            failures: 0,
            day: 0,
            day_articles: 0,
        }
    }
}

/// Which articles a page lists.
#[derive(Debug, Clone)]
pub struct ArticleFilter {
    pub categories: CategorySet,
    pub markets: MarketSet,
    pub source: Option<NewsSourceId>,
    pub since: Timestamp,
    /// Only articles published before this time.
    pub until: Option<Timestamp>,
    pub before: Option<NewsCursor>,
}

/// Past every stored article: a time later than any, as JavaScript counts exactly.
const NO_END_TIME: Timestamp = Timestamp::from_unix_ms(9_007_199_254_740_991);
/// Above every article id, which is lowercase hex.
const NO_END_ID: &str = "g";

impl ArticleFilter {
    /// The first `(published_at, id)` the page does not list: the cursor or the end of the span,
    /// whichever comes first. An end time pairs with "", below every id.
    pub fn page_end(&self) -> (Timestamp, &str) {
        let cursor = self
            .before
            .as_ref()
            .map(|cursor| (cursor.published_at, cursor.id.as_str()));
        let until = self.until.map(|until| (until, ""));
        cursor
            .into_iter()
            .chain(until)
            .min()
            .unwrap_or((NO_END_TIME, NO_END_ID))
    }

    fn matches(&self, article: &NewsArticle) -> bool {
        let categories = self.categories.items();
        let markets = self.markets.items();
        (categories.is_empty()
            || article
                .categories
                .iter()
                .any(|category| categories.contains(category)))
            && (markets.is_empty()
                || article
                    .impacts
                    .iter()
                    .any(|impact| markets.contains(&impact.instrument)))
            && self.source.is_none_or(|source| article.source == source)
            && article.published_at_ms >= self.since
            && (article.published_at_ms, article.id.as_str()) < self.page_end()
    }
}

/// One market an article may influence, as the overview counts it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImpactPoint {
    pub instrument: InstrumentId,
    pub published_at: Timestamp,
    pub direction: ImpactDirection,
    pub strength: ImpactStrength,
}

/// One category an article is in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TopicPoint {
    pub category: NewsCategory,
    pub published_at: Timestamp,
}

#[async_trait]
pub trait NewsStore: Send + Sync {
    /// The source's state, if it ever ran.
    async fn source_state(&self, source: NewsSourceId) -> StoreResult<Option<SourceState>>;
    /// Which of `ids` are already stored.
    async fn known(&self, ids: &[ArticleId]) -> StoreResult<Vec<ArticleId>>;
    /// Stores `articles` and the source's `state` in one transaction. An article already stored
    /// stays as it is. Returns how many were new.
    async fn save(&self, state: &SourceState, articles: &[NewsArticle]) -> StoreResult<usize>;
    /// Newest first: published time, then id, both descending.
    async fn articles(&self, filter: &ArticleFilter, limit: u32) -> StoreResult<Vec<NewsArticle>>;
    async fn article(&self, id: &ArticleId) -> StoreResult<Option<NewsArticle>>;
    /// Impacts of articles published in `span`, at most `MAX_OVERVIEW_ROWS`.
    async fn impacts(&self, span: OverviewSpan) -> StoreResult<Vec<ImpactPoint>>;
    /// Categories of articles published in `span`, at most `MAX_OVERVIEW_ROWS`.
    async fn topics(&self, span: OverviewSpan) -> StoreResult<Vec<TopicPoint>>;
    /// Deletes articles published before `before`.
    async fn expire(&self, before: Timestamp) -> StoreResult<()>;
}

/// The overview of `span`, from two bounded reads.
pub async fn overview(
    store: &dyn NewsStore,
    span: OverviewSpan,
    now: Timestamp,
) -> StoreResult<NewsOverview> {
    let (impacts, topics) =
        futures_util::future::try_join(store.impacts(span), store.topics(span)).await?;
    let mut markets: Vec<MarketPulse> = TRACKED
        .iter()
        .map(|market| MarketPulse::empty(market.id(), span))
        .collect();
    for point in &impacts {
        let pulse = markets
            .iter_mut()
            .find(|pulse| pulse.instrument == point.instrument);
        if let (Some(pulse), Some(index)) = (pulse, span.bucket_of(point.published_at)) {
            pulse.count(index, point.direction, point.strength);
        }
    }
    let mut topic_buckets = vec![vec![0; span.buckets()]; NewsCategory::ALL.len()];
    for point in &topics {
        if let Some(index) = span.bucket_of(point.published_at) {
            topic_buckets[point.category.index()][index] += 1;
        }
    }
    let topics = NewsCategory::ALL
        .iter()
        .zip(topic_buckets)
        .map(|(category, buckets)| TopicPulse {
            category: *category,
            articles: buckets.iter().sum(),
            buckets,
        })
        .collect();
    Ok(NewsOverview {
        start_ms: span.start,
        end_ms: span.end,
        bucket_ms: OVERVIEW_BUCKET.as_millis() as u64,
        markets,
        topics,
        read_at_ms: now,
    })
}

/// Articles and source states in memory, for tests and the native examples.
#[derive(Default)]
pub struct MemoryNewsStore {
    inner: Mutex<Memory>,
}

#[derive(Default)]
struct Memory {
    articles: Vec<NewsArticle>,
    states: HashMap<NewsSourceId, SourceState>,
    /// Makes every call fail, to test outages.
    failing: bool,
}

impl MemoryNewsStore {
    fn lock(&self) -> StoreResult<std::sync::MutexGuard<'_, Memory>> {
        let memory = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        if memory.failing {
            return Err(StoreError);
        }
        Ok(memory)
    }

    /// Makes every later call fail, or work again.
    pub fn fail(&self, failing: bool) {
        self.inner
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .failing = failing;
    }

    pub fn len(&self) -> usize {
        self.inner
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .articles
            .len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

#[async_trait]
impl NewsStore for MemoryNewsStore {
    async fn source_state(&self, source: NewsSourceId) -> StoreResult<Option<SourceState>> {
        Ok(self.lock()?.states.get(&source).cloned())
    }

    async fn known(&self, ids: &[ArticleId]) -> StoreResult<Vec<ArticleId>> {
        let memory = self.lock()?;
        Ok(ids
            .iter()
            .filter(|id| memory.articles.iter().any(|article| &article.id == *id))
            .cloned()
            .collect())
    }

    async fn save(&self, state: &SourceState, articles: &[NewsArticle]) -> StoreResult<usize> {
        let mut memory = self.lock()?;
        let mut added = 0;
        for article in articles {
            if memory.articles.iter().all(|known| known.id != article.id) {
                memory.articles.push(article.clone());
                added += 1;
            }
        }
        memory.states.insert(state.source, state.clone());
        Ok(added)
    }

    async fn articles(&self, filter: &ArticleFilter, limit: u32) -> StoreResult<Vec<NewsArticle>> {
        let memory = self.lock()?;
        let mut found: Vec<NewsArticle> = memory
            .articles
            .iter()
            .filter(|article| filter.matches(article))
            .cloned()
            .collect();
        found.sort_by(|a, b| {
            (b.published_at_ms, b.id.as_str()).cmp(&(a.published_at_ms, a.id.as_str()))
        });
        found.truncate(limit as usize);
        Ok(found)
    }

    async fn article(&self, id: &ArticleId) -> StoreResult<Option<NewsArticle>> {
        Ok(self
            .lock()?
            .articles
            .iter()
            .find(|article| &article.id == id)
            .cloned())
    }

    async fn impacts(&self, span: OverviewSpan) -> StoreResult<Vec<ImpactPoint>> {
        let memory = self.lock()?;
        Ok(memory
            .articles
            .iter()
            .filter(|article| (span.start..span.end).contains(&article.published_at_ms))
            .flat_map(|article| {
                article.impacts.iter().map(|impact| ImpactPoint {
                    instrument: impact.instrument.clone(),
                    published_at: article.published_at_ms,
                    direction: impact.direction,
                    strength: impact.strength,
                })
            })
            .take(MAX_OVERVIEW_ROWS as usize)
            .collect())
    }

    async fn topics(&self, span: OverviewSpan) -> StoreResult<Vec<TopicPoint>> {
        let memory = self.lock()?;
        Ok(memory
            .articles
            .iter()
            .filter(|article| (span.start..span.end).contains(&article.published_at_ms))
            .flat_map(|article| {
                article.categories.iter().map(|category| TopicPoint {
                    category: *category,
                    published_at: article.published_at_ms,
                })
            })
            .take(MAX_OVERVIEW_ROWS as usize)
            .collect())
    }

    async fn expire(&self, before: Timestamp) -> StoreResult<()> {
        self.lock()?
            .articles
            .retain(|article| article.published_at_ms >= before);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn filter(before: Option<(i64, &str)>, until: Option<i64>) -> ArticleFilter {
        ArticleFilter {
            categories: CategorySet::default(),
            markets: MarketSet::default(),
            source: None,
            since: Timestamp::from_unix_ms(0),
            until: until.map(Timestamp::from_unix_ms),
            before: before.map(|(at, id)| NewsCursor {
                published_at: Timestamp::from_unix_ms(at),
                id: ArticleId::parse(id).unwrap(),
            }),
        }
    }

    #[test]
    fn a_page_ends_at_its_cursor_or_its_span_whichever_is_first() {
        let id = "0123456789abcdef0123456789abcdef";
        let at = |ms| Timestamp::from_unix_ms(ms);
        assert_eq!(filter(None, None).page_end(), (NO_END_TIME, NO_END_ID));
        assert_eq!(filter(None, Some(10)).page_end(), (at(10), ""));
        assert_eq!(filter(Some((5, id)), Some(10)).page_end(), (at(5), id));
        assert_eq!(filter(Some((10, id)), Some(10)).page_end(), (at(10), ""));
        assert_eq!(filter(Some((20, id)), Some(10)).page_end(), (at(10), ""));
        // Every id sorts between the two ends.
        assert!(("", id) < (NO_END_ID, ""));
        assert!(id < NO_END_ID);
    }
}
