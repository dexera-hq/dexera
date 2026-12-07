//! The `NewsStore` port, its records and an in-memory adapter for tests. The D1 adapter lives in
//! `worker_entry`, in the market database (`MARKET_DB`), with the statements in `sql`.

use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
};

use async_trait::async_trait;

use super::{
    ArticleId, CategorySet, ImpactDirection, ImpactStrength, MarketPulse, NewsArticle,
    NewsCategory, NewsCursor, NewsOverview, NewsSourceId, NewsSourceStatus, NewsWindow,
    PulseBucket, TopicPulse, lexicon::TRACKED,
};
use crate::{
    clock::Timestamp,
    market::InstrumentId,
    store::{StoreError, StoreResult},
};

/// Impact or topic rows one overview reads, at most: a busy week of news.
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
    /// Its stories published in the day before the read; only `sources` fills it.
    pub articles_day: u32,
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
            articles_day: 0,
        }
    }
}

/// Which articles a page lists.
#[derive(Debug, Clone)]
pub struct ArticleFilter {
    pub categories: CategorySet,
    pub market: Option<InstrumentId>,
    pub source: Option<NewsSourceId>,
    pub since: Timestamp,
    pub before: Option<NewsCursor>,
}

impl ArticleFilter {
    fn matches(&self, article: &NewsArticle) -> bool {
        let categories = self.categories.categories();
        (categories.is_empty()
            || article
                .categories
                .iter()
                .any(|category| categories.contains(category)))
            && self.market.as_ref().is_none_or(|market| {
                article
                    .impacts
                    .iter()
                    .any(|impact| &impact.instrument == market)
            })
            && self.source.is_none_or(|source| article.source == source)
            && article.published_at_ms >= self.since
            && self.before.as_ref().is_none_or(|cursor| {
                (article.published_at_ms, article.id.as_str())
                    < (cursor.published_at, cursor.id.as_str())
            })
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
    /// Impacts of articles published from `since`, at most `MAX_OVERVIEW_ROWS`.
    async fn impacts(&self, since: Timestamp) -> StoreResult<Vec<ImpactPoint>>;
    /// Categories of articles published from `since`, at most `MAX_OVERVIEW_ROWS`.
    async fn topics(&self, since: Timestamp) -> StoreResult<Vec<TopicPoint>>;
    /// Every source that ran, each with the stories stored since `day_since`.
    async fn sources(&self, day_since: Timestamp) -> StoreResult<Vec<SourceState>>;
    /// Deletes articles published before `before`.
    async fn expire(&self, before: Timestamp) -> StoreResult<()>;
}

/// The bucket `at` falls in, if it is inside the window starting at `start`.
fn bucket(window: NewsWindow, start: Timestamp, at: Timestamp) -> Option<usize> {
    let offset = at.unix_ms() - start.unix_ms();
    let width = i64::try_from(window.bucket().as_millis()).ok()?;
    let index = usize::try_from(offset.checked_div(width)?).ok()?;
    (offset >= 0 && index < window.buckets()).then_some(index)
}

/// The overview of `window` ending at `now`, from two bounded reads.
pub async fn overview(
    store: &dyn NewsStore,
    window: NewsWindow,
    now: Timestamp,
) -> StoreResult<NewsOverview> {
    let width = i64::try_from(window.bucket().as_millis()).map_err(|_| StoreError)?;
    // Buckets end on whole hours (or six hours), so a minute later the same buckets are read.
    let end = Timestamp::from_unix_ms((now.unix_ms().div_euclid(width) + 1) * width);
    let start = end - window.span();
    let (impacts, topics) =
        futures_util::future::try_join(store.impacts(start), store.topics(start)).await?;
    let markets = TRACKED
        .iter()
        .filter_map(|market| InstrumentId::parse(market.instrument))
        .map(|instrument| {
            let mut pulse = MarketPulse {
                instrument: instrument.clone(),
                articles: 0,
                up: 0,
                down: 0,
                mixed: 0,
                net: 0,
                buckets: vec![PulseBucket::default(); window.buckets()],
            };
            for point in impacts
                .iter()
                .filter(|point| point.instrument == instrument)
            {
                let Some(index) = bucket(window, start, point.published_at) else {
                    continue;
                };
                let signed = match point.direction {
                    ImpactDirection::Up => {
                        pulse.up += 1;
                        point.strength.weight()
                    }
                    ImpactDirection::Down => {
                        pulse.down += 1;
                        -point.strength.weight()
                    }
                    ImpactDirection::Mixed | ImpactDirection::Unclear => {
                        pulse.mixed += 1;
                        0
                    }
                };
                pulse.articles += 1;
                pulse.net += signed;
                pulse.buckets[index].articles += 1;
                pulse.buckets[index].net += signed;
            }
            pulse
        })
        .collect();
    let topics = NewsCategory::ALL
        .iter()
        .map(|category| {
            let mut buckets = vec![0; window.buckets()];
            for point in topics.iter().filter(|point| point.category == *category) {
                if let Some(index) = bucket(window, start, point.published_at) {
                    buckets[index] += 1;
                }
            }
            TopicPulse {
                category: *category,
                articles: buckets.iter().sum(),
                buckets,
            }
        })
        .collect();
    Ok(NewsOverview {
        window,
        start_ms: start,
        end_ms: end,
        bucket_ms: u64::try_from(width).map_err(|_| StoreError)?,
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

    async fn impacts(&self, since: Timestamp) -> StoreResult<Vec<ImpactPoint>> {
        let memory = self.lock()?;
        Ok(memory
            .articles
            .iter()
            .filter(|article| article.published_at_ms >= since)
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

    async fn topics(&self, since: Timestamp) -> StoreResult<Vec<TopicPoint>> {
        let memory = self.lock()?;
        Ok(memory
            .articles
            .iter()
            .filter(|article| article.published_at_ms >= since)
            .flat_map(|article| {
                article.categories.iter().map(|category| TopicPoint {
                    category: *category,
                    published_at: article.published_at_ms,
                })
            })
            .take(MAX_OVERVIEW_ROWS as usize)
            .collect())
    }

    async fn sources(&self, day_since: Timestamp) -> StoreResult<Vec<SourceState>> {
        let memory = self.lock()?;
        Ok(memory
            .states
            .values()
            .map(|state| SourceState {
                articles_day: u32::try_from(
                    memory
                        .articles
                        .iter()
                        .filter(|article| {
                            article.source == state.source && article.published_at_ms >= day_since
                        })
                        .count(),
                )
                .unwrap_or(u32::MAX),
                ..state.clone()
            })
            .collect())
    }

    async fn expire(&self, before: Timestamp) -> StoreResult<()> {
        self.lock()?
            .articles
            .retain(|article| article.published_at_ms >= before);
        Ok(())
    }
}
