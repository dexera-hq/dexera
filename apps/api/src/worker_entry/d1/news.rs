//! Stored news, in the market database. The statements are in `intelligence::sql`.

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::json;
use worker::wasm_bindgen::JsValue;

use super::{D1Store, number, optional_text, optional_time, stored, text, time};
use crate::{
    clock::Timestamp,
    intelligence::{
        ArticleId, ImpactDirection, ImpactStrength, MarketImpact, NewsArticle, NewsCategory,
        NewsSourceId, NewsSourceStatus, OverviewSpan, Provenance,
        sql::{self, NO_CURSOR_ID},
        store::{
            ArticleFilter, ImpactPoint, MAX_OVERVIEW_ROWS, NewsStore, SourceState, TopicPoint,
        },
    },
    market::InstrumentId,
    store::{StoreError, StoreResult},
};

/// What `detail` holds: Dexera's own reading of the article.
#[derive(Serialize, Deserialize)]
struct Detail {
    categories: Vec<NewsCategory>,
    impacts: Vec<MarketImpact>,
    terms: Vec<String>,
    provenance: Provenance,
}

#[derive(Deserialize)]
struct ArticleRow {
    id: String,
    source: String,
    url: String,
    headline: String,
    summary: String,
    author: Option<String>,
    section: Option<String>,
    published_at: i64,
    ingested_at: i64,
    detail: String,
}

impl ArticleRow {
    fn into_article(self) -> StoreResult<NewsArticle> {
        let detail: Detail = serde_json::from_str(&self.detail).map_err(|_| {
            tracing::error!("news_detail_unreadable");
            StoreError
        })?;
        if detail.categories.is_empty() {
            return Err(StoreError);
        }
        Ok(NewsArticle {
            id: stored(&self.id, ArticleId::parse)?,
            source: stored(&self.source, NewsSourceId::parse)?,
            url: self.url,
            headline: self.headline,
            summary: self.summary,
            author: self.author,
            section: self.section,
            published_at_ms: Timestamp::from_unix_ms(self.published_at),
            ingested_at_ms: Timestamp::from_unix_ms(self.ingested_at),
            categories: detail.categories,
            impacts: detail.impacts,
            terms: detail.terms,
            provenance: detail.provenance,
        })
    }
}

#[derive(Deserialize)]
struct SourceRow {
    source: String,
    status: String,
    etag: Option<String>,
    last_modified: Option<String>,
    checked_at: Option<i64>,
    changed_at: Option<i64>,
    failures: i64,
    day: i64,
    day_articles: i64,
}

impl SourceRow {
    fn into_state(self) -> StoreResult<SourceState> {
        Ok(SourceState {
            source: stored(&self.source, NewsSourceId::parse)?,
            status: stored(&self.status, NewsSourceStatus::parse)?,
            etag: self.etag,
            last_modified: self.last_modified,
            checked_at: self.checked_at.map(Timestamp::from_unix_ms),
            changed_at: self.changed_at.map(Timestamp::from_unix_ms),
            failures: u32::try_from(self.failures).unwrap_or(u32::MAX),
            day: self.day,
            day_articles: u32::try_from(self.day_articles).unwrap_or(u32::MAX),
        })
    }
}

#[derive(Deserialize)]
struct IdRow {
    id: String,
}

#[derive(Deserialize)]
struct ImpactRow {
    instrument: String,
    published_at: i64,
    direction: String,
    strength: String,
}

#[derive(Deserialize)]
struct TopicRow {
    category: String,
    published_at: i64,
}

/// The JSON array the save statements read.
fn payload(articles: &[NewsArticle]) -> StoreResult<String> {
    let rows: Vec<serde_json::Value> = articles
        .iter()
        .map(|article| {
            let detail = serde_json::to_string(&Detail {
                categories: article.categories.clone(),
                impacts: article.impacts.clone(),
                terms: article.terms.clone(),
                provenance: article.provenance.clone(),
            })?;
            Ok(json!({
                "id": article.id.as_str(),
                "source": article.source.as_str(),
                "url": article.url,
                "headline": article.headline,
                "summary": article.summary,
                "author": article.author,
                "section": article.section,
                "published_at": article.published_at_ms.unix_ms(),
                "ingested_at": article.ingested_at_ms.unix_ms(),
                "categories": NewsCategory::bits(&article.categories),
                "detail": detail,
                "topics": article.categories.iter().map(|category| category.as_str()).collect::<Vec<_>>(),
                "impacts": article
                    .impacts
                    .iter()
                    .map(|impact| json!([impact.instrument.as_str(), impact.direction.as_str(), impact.strength.as_str()]))
                    .collect::<Vec<_>>(),
            }))
        })
        .collect::<Result<_, serde_json::Error>>()
        .map_err(|_| StoreError)?;
    Ok(serde_json::Value::Array(rows).to_string())
}

#[async_trait]
impl NewsStore for D1Store {
    async fn source_state(&self, source: NewsSourceId) -> StoreResult<Option<SourceState>> {
        self.first::<SourceRow>(
            "news_source_state",
            sql::SOURCE_STATE,
            vec![text(source.as_str())],
        )
        .await?
        .map(SourceRow::into_state)
        .transpose()
    }

    async fn known(&self, ids: &[ArticleId]) -> StoreResult<Vec<ArticleId>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let list = serde_json::to_string(&ids.iter().map(ArticleId::as_str).collect::<Vec<_>>())
            .map_err(|_| StoreError)?;
        self.all::<IdRow>("news_known", sql::KNOWN, vec![text(&list)])
            .await?
            .into_iter()
            .map(|row| stored(&row.id, ArticleId::parse))
            .collect()
    }

    async fn save(&self, state: &SourceState, articles: &[NewsArticle]) -> StoreResult<usize> {
        let mut statements = Vec::new();
        if !articles.is_empty() {
            let rows = payload(articles)?;
            statements.push((sql::SAVE_ARTICLES, vec![text(&rows)]));
            statements.push((sql::SAVE_TOPICS, vec![text(&rows)]));
            statements.push((sql::SAVE_IMPACTS, vec![text(&rows)]));
        }
        statements.push((
            sql::SAVE_SOURCE,
            vec![
                text(state.source.as_str()),
                text(state.status.as_str()),
                optional_text(state.etag.as_deref()),
                optional_text(state.last_modified.as_deref()),
                optional_time(state.checked_at),
                optional_time(state.changed_at),
                number(state.failures),
                number(state.day),
                number(state.day_articles),
            ],
        ));
        let results = self.batch("news_save", statements).await?;
        if articles.is_empty() {
            return Ok(0);
        }
        Self::changed(&results, 0, "news_save")
    }

    async fn articles(&self, filter: &ArticleFilter, limit: u32) -> StoreResult<Vec<NewsArticle>> {
        // Without a cursor, the end of the span: every id sorts above "" and below the sentinel.
        let (before_at, before_id) = match (&filter.before, filter.until) {
            (Some(cursor), _) => (time(cursor.published_at), text(cursor.id.as_str())),
            (None, Some(until)) => (time(until), text("")),
            (None, None) => (
                JsValue::from_f64(9_007_199_254_740_991.0),
                text(NO_CURSOR_ID),
            ),
        };
        let mut values = vec![
            time(filter.since),
            before_at,
            before_id,
            number(filter.categories.bits()),
            optional_text(filter.source.map(NewsSourceId::as_str)),
            number(limit),
        ];
        // The most selective index: the market's, then a single category's, then time's.
        let statement = match (filter.markets.markets(), filter.categories.categories()) {
            ([market], _) => {
                values.push(text(market.as_str()));
                sql::ARTICLES_BY_MARKET
            }
            ([], [category]) => {
                values.push(text(category.as_str()));
                sql::ARTICLES_BY_CATEGORY
            }
            ([], _) => sql::ARTICLES,
            (markets, _) => {
                let ids: Vec<&str> = markets.iter().map(InstrumentId::as_str).collect();
                values.push(text(&json!(ids).to_string()));
                sql::ARTICLES_BY_MARKETS
            }
        };
        self.all::<ArticleRow>("news_articles", statement, values)
            .await?
            .into_iter()
            .map(ArticleRow::into_article)
            .collect()
    }

    async fn article(&self, id: &ArticleId) -> StoreResult<Option<NewsArticle>> {
        self.first::<ArticleRow>("news_article", sql::ARTICLE, vec![text(id.as_str())])
            .await?
            .map(ArticleRow::into_article)
            .transpose()
    }

    async fn impacts(&self, span: OverviewSpan) -> StoreResult<Vec<ImpactPoint>> {
        let rows = self
            .all::<ImpactRow>(
                "news_impacts_in",
                sql::IMPACTS_IN,
                vec![time(span.start), time(span.end), number(MAX_OVERVIEW_ROWS)],
            )
            .await?;
        rows.into_iter()
            .map(|row| {
                Ok(ImpactPoint {
                    instrument: stored(&row.instrument, InstrumentId::parse)?,
                    published_at: Timestamp::from_unix_ms(row.published_at),
                    direction: stored(&row.direction, ImpactDirection::parse)?,
                    strength: stored(&row.strength, ImpactStrength::parse)?,
                })
            })
            .collect()
    }

    async fn topics(&self, span: OverviewSpan) -> StoreResult<Vec<TopicPoint>> {
        let rows = self
            .all::<TopicRow>(
                "news_topics_in",
                sql::TOPICS_IN,
                vec![time(span.start), time(span.end), number(MAX_OVERVIEW_ROWS)],
            )
            .await?;
        rows.into_iter()
            .map(|row| {
                Ok(TopicPoint {
                    category: stored(&row.category, NewsCategory::parse)?,
                    published_at: Timestamp::from_unix_ms(row.published_at),
                })
            })
            .collect()
    }

    async fn expire(&self, before: Timestamp) -> StoreResult<()> {
        self.batch(
            "news_expire",
            vec![
                (sql::EXPIRE_IMPACTS, vec![time(before)]),
                (sql::EXPIRE_TOPICS, vec![time(before)]),
                (sql::EXPIRE_ARTICLES, vec![time(before)]),
            ],
        )
        .await
        .map(drop)
    }
}
