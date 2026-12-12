//! The statements of stored Intelligence (news, positioning, statistics and every source's
//! state), exported like `wallets::sql` so a local D1 runs these very ones in the harness
//! (`tests/harness/news.test.mjs`, `tests/harness/intelligence.test.mjs`). Every write takes its
//! rows as one JSON array, so a run's items are one statement however many there are.

#![cfg_attr(
    not(target_arch = "wasm32"),
    allow(dead_code, reason = "used by the D1 adapter")
)]

/// Columns of an article as the D1 adapter reads them.
macro_rules! article_columns {
    () => {
        "news_articles.id, news_articles.source, news_articles.url, news_articles.headline, \
         news_articles.summary, news_articles.author, news_articles.section, \
         news_articles.published_at, news_articles.ingested_at, news_articles.detail"
    };
}

/// Columns of a source's state, as it is written and read.
macro_rules! source_columns {
    () => {
        "source, status, etag, last_modified, checked_at, changed_at, failures, day, day_items, cursor"
    };
}

/// Updates every column of a source's state from `excluded`.
macro_rules! source_update {
    () => {
        " ON CONFLICT (source) DO UPDATE SET status = excluded.status, etag = excluded.etag, \
           last_modified = excluded.last_modified, checked_at = excluded.checked_at, \
           changed_at = excluded.changed_at, failures = excluded.failures, day = excluded.day, \
           day_items = excluded.day_items, cursor = excluded.cursor"
    };
}

/// The filters every page shares: any of the categories of bits `?4` (0 for any), and source `?5`
/// (null for any).
macro_rules! page_filters {
    () => {
        "(?4 = 0 OR (news_articles.categories & ?4) <> 0) \
         AND (?5 IS NULL OR news_articles.source = ?5)"
    };
}

/// A page read through `$index`, an index table keyed by `$key = ?7` and ordered by time and
/// article, so it reads about as many rows as it returns.
macro_rules! page_through {
    ($index:literal, $key:literal) => {
        concat!(
            "SELECT ",
            article_columns!(),
            " FROM ",
            $index,
            " JOIN news_articles ON news_articles.id = ",
            $index,
            ".article \
             WHERE ",
            $index,
            ".",
            $key,
            " = ?7 AND ",
            $index,
            ".published_at >= ?1 \
               AND (",
            $index,
            ".published_at, ",
            $index,
            ".article) < (?2, ?3) AND ",
            page_filters!(),
            " ORDER BY ",
            $index,
            ".published_at DESC, ",
            $index,
            ".article DESC LIMIT ?6"
        )
    };
}

/// Source `?1`'s state.
pub const SOURCE_STATE: &str = concat!(
    "SELECT ",
    source_columns!(),
    " FROM intel_sources WHERE source = ?1"
);

/// Which of the ids in `?1`, a JSON array, are stored.
pub const KNOWN: &str =
    "SELECT id FROM news_articles WHERE id IN (SELECT value FROM json_each(?1))";

/// Stores the articles of `?1`, a JSON array of objects, unless already stored.
pub const SAVE_ARTICLES: &str = "INSERT INTO news_articles \
       (id, source, url, headline, summary, author, section, published_at, ingested_at, categories, detail) \
     SELECT json_extract(value, '$.id'), json_extract(value, '$.source'), json_extract(value, '$.url'), \
       json_extract(value, '$.headline'), json_extract(value, '$.summary'), \
       json_extract(value, '$.author'), json_extract(value, '$.section'), \
       json_extract(value, '$.published_at'), json_extract(value, '$.ingested_at'), \
       json_extract(value, '$.categories'), json_extract(value, '$.detail') \
     FROM json_each(?1) WHERE true \
     ON CONFLICT (id) DO NOTHING";

/// Stores the categories of the articles of `?1`.
pub const SAVE_TOPICS: &str = "INSERT INTO news_topics (category, published_at, article) \
     SELECT topic.value, json_extract(article.value, '$.published_at'), json_extract(article.value, '$.id') \
     FROM json_each(?1) AS article, json_each(article.value, '$.topics') AS topic WHERE true \
     ON CONFLICT DO NOTHING";

/// Stores the impacts of the articles of `?1`, each `[instrument, direction, strength]`.
pub const SAVE_IMPACTS: &str = "INSERT INTO news_impacts (instrument, published_at, article, direction, strength) \
     SELECT json_extract(impact.value, '$[0]'), json_extract(article.value, '$.published_at'), \
       json_extract(article.value, '$.id'), json_extract(impact.value, '$[1]'), \
       json_extract(impact.value, '$[2]') \
     FROM json_each(?1) AS article, json_each(article.value, '$.impacts') AS impact WHERE true \
     ON CONFLICT DO NOTHING";

/// Records how news source `?1`'s run went, checked at `?5`. The day's count `?9` grows by the
/// articles of `?11`, a JSON array like `SAVE_ARTICLES` takes, that this run inserted: the ones
/// ingested at `?5`, so those another run stored first are not counted twice. `?10` is the cursor.
pub const SAVE_SOURCE: &str = concat!(
    "INSERT INTO intel_sources (",
    source_columns!(),
    ") VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 + (SELECT count(*) FROM news_articles \
       WHERE ingested_at = ?5 AND id IN (SELECT json_extract(value, '$.id') FROM json_each(?11))), ?10)",
    source_update!()
);

/// Records how any source's run went, every column as given.
pub const SAVE_STATE: &str = concat!(
    "INSERT INTO intel_sources (",
    source_columns!(),
    ") VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
    source_update!()
);

/// Stores the positioning weeks of `?1`, a JSON array of `[market, report_date, open_interest,
/// positions]`, `?2` the time they were read. A stored week is replaced only when a figure changed.
pub const SAVE_WEEKS: &str = "INSERT INTO cot_reports (market, report_date, open_interest, positions, ingested_at) \
     SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), \
       json_extract(value, '$[3]'), ?2 \
     FROM json_each(?1) WHERE true \
     ON CONFLICT (market, report_date) DO UPDATE SET open_interest = excluded.open_interest, \
       positions = excluded.positions, ingested_at = excluded.ingested_at \
     WHERE cot_reports.open_interest <> excluded.open_interest \
       OR cot_reports.positions <> excluded.positions";

/// Every week from `?1`, by market and date, at most `?2`.
pub const WEEKS: &str = "SELECT market, report_date, open_interest, positions FROM cot_reports \
     WHERE report_date >= ?1 ORDER BY market, report_date LIMIT ?2";

/// Deletes weeks before `?1`.
pub const EXPIRE_WEEKS: &str = "DELETE FROM cot_reports WHERE report_date < ?1";

/// Replaces market `?1`'s statistics with `?3`, computed at `?2`.
pub const SAVE_STATS: &str = "INSERT INTO intel_market_stats (instrument, computed_at, detail) \
     VALUES (?1, ?2, ?3) \
     ON CONFLICT (instrument) DO UPDATE SET computed_at = excluded.computed_at, detail = excluded.detail";

/// Every market's statistics, at most `?1`.
pub const ALL_STATS: &str =
    "SELECT instrument, detail FROM intel_market_stats ORDER BY instrument LIMIT ?1";

/// Replaces market `?1`'s funding: its summary `?3` and hourly rates `?4`, computed at `?2`.
pub const SAVE_FUNDING: &str = "INSERT INTO intel_funding (instrument, computed_at, summary, series) \
     VALUES (?1, ?2, ?3, ?4) \
     ON CONFLICT (instrument) DO UPDATE SET computed_at = excluded.computed_at, \
     summary = excluded.summary, series = excluded.series";

/// Market `?1`'s funding summary and hourly rates.
pub const FUNDING: &str =
    "SELECT instrument, summary, series FROM intel_funding WHERE instrument = ?1";

/// Every market's funding summary (not its rates), at most `?1`.
pub const FUNDING_SUMMARIES: &str =
    "SELECT instrument, summary FROM intel_funding ORDER BY instrument LIMIT ?1";

/// Replaces bank `?1`'s meetings with the JSON array `?3`, read at `?2`.
pub const SAVE_MEETINGS: &str = "INSERT INTO intel_meetings (bank, updated_at, detail) \
     VALUES (?1, ?2, ?3) \
     ON CONFLICT (bank) DO UPDATE SET updated_at = excluded.updated_at, detail = excluded.detail";

/// Every bank's meetings, at most `?1` banks.
pub const MEETINGS: &str = "SELECT bank, detail FROM intel_meetings ORDER BY bank LIMIT ?1";

/// Stores the economic calendar occurrences of `?1`, a JSON array of objects, read at `?2`.
/// An unchanged occurrence is skipped so repeated syncs write zero rows.
pub const SAVE_ECONOMIC_EVENTS: &str = "INSERT INTO intel_economic_events \
       (id, event_id, at_ms, country, currency, importance, sector, detail, updated_at) \
     SELECT json_extract(value, '$.id'), json_extract(value, '$.event_id'), \
       json_extract(value, '$.at_ms'), json_extract(value, '$.country'), \
       json_extract(value, '$.currency'), json_extract(value, '$.importance'), \
       json_extract(value, '$.sector'), json_extract(value, '$.detail'), ?2 \
     FROM json_each(?1) WHERE true \
     ON CONFLICT (id) DO UPDATE SET event_id = excluded.event_id, at_ms = excluded.at_ms, \
       country = excluded.country, currency = excluded.currency, \
       importance = excluded.importance, sector = excluded.sector, \
       detail = excluded.detail, updated_at = excluded.updated_at \
     WHERE intel_economic_events.event_id <> excluded.event_id \
       OR intel_economic_events.at_ms <> excluded.at_ms \
       OR intel_economic_events.country <> excluded.country \
       OR intel_economic_events.currency <> excluded.currency \
       OR intel_economic_events.importance <> excluded.importance \
       OR intel_economic_events.sector <> excluded.sector \
       OR intel_economic_events.detail <> excluded.detail";

/// Economic calendar occurrences in `[?1, ?2)`, optionally filtered by JSON arrays of countries
/// (`?3`), importance levels (`?4`) and sectors (`?5`), ordered by time, at most `?6`.
pub const ECONOMIC_EVENTS: &str = "SELECT id, event_id, at_ms, country, currency, importance, sector, detail \
     FROM intel_economic_events \
     WHERE at_ms >= ?1 AND at_ms < ?2 \
       AND (?3 IS NULL OR country IN (SELECT value FROM json_each(?3))) \
       AND (?4 IS NULL OR importance IN (SELECT value FROM json_each(?4))) \
       AND (?5 IS NULL OR sector IN (SELECT value FROM json_each(?5))) \
     ORDER BY at_ms ASC, id ASC LIMIT ?6";

/// Stored occurrences of economic series `?1`, newest first, at most `?2`.
pub const ECONOMIC_EVENT_HISTORY: &str = "SELECT id, event_id, at_ms, country, currency, importance, sector, detail \
     FROM intel_economic_events \
     WHERE event_id = ?1 \
     ORDER BY at_ms DESC, id DESC LIMIT ?2";

/// Distinct `(country, currency)` pairs present in the stored economic calendar, at most `?1`.
pub const ECONOMIC_COUNTRIES: &str = "SELECT DISTINCT country, currency FROM intel_economic_events \
     ORDER BY country ASC, currency ASC LIMIT ?1";

/// Deletes economic calendar occurrences before `?1`.
pub const EXPIRE_ECONOMIC_EVENTS: &str = "DELETE FROM intel_economic_events WHERE at_ms < ?1";

/// Articles published from `?1` and before `(?2, ?3)` (`ArticleFilter::page_end`), with the
/// page filters, newest first, at most `?6`.
pub const ARTICLES: &str = concat!(
    "SELECT ",
    article_columns!(),
    " FROM news_articles \
     WHERE published_at >= ?1 AND (published_at, id) < (?2, ?3) AND ",
    page_filters!(),
    " ORDER BY published_at DESC, id DESC LIMIT ?6"
);

/// As `ARTICLES`, for articles that may influence market `?7`, through its index.
pub const ARTICLES_BY_MARKET: &str = page_through!("news_impacts", "instrument");

/// As `ARTICLES`, for articles that may influence any market of the JSON array `?7`. Each market's
/// rows in the span are read through its index, so an article that names several is listed once.
pub const ARTICLES_BY_MARKETS: &str = concat!(
    "SELECT ",
    article_columns!(),
    " FROM news_articles \
     WHERE id IN (SELECT news_impacts.article FROM json_each(?7) AS wanted \
         JOIN news_impacts ON news_impacts.instrument = wanted.value \
         WHERE news_impacts.published_at >= ?1 \
           AND (news_impacts.published_at, news_impacts.article) < (?2, ?3)) AND ",
    page_filters!(),
    " ORDER BY published_at DESC, id DESC LIMIT ?6"
);

/// As `ARTICLES`, for articles in category `?7`, through its index.
pub const ARTICLES_BY_CATEGORY: &str = page_through!("news_topics", "category");

/// Article `?1`.
pub const ARTICLE: &str = concat!(
    "SELECT ",
    article_columns!(),
    " FROM news_articles WHERE id = ?1"
);

/// Impacts of articles published from `?1` and before `?2`, at most `?3`.
pub const IMPACTS_IN: &str = "SELECT instrument, published_at, direction, strength FROM news_impacts \
     WHERE published_at >= ?1 AND published_at < ?2 ORDER BY published_at LIMIT ?3";

/// Categories of articles published from `?1` and before `?2`, at most `?3`.
pub const TOPICS_IN: &str = "SELECT category, published_at, article FROM news_topics \
     WHERE published_at >= ?1 AND published_at < ?2 ORDER BY published_at LIMIT ?3";

/// Deletes what was published before `?1`, in one batch.
pub const EXPIRE_IMPACTS: &str = "DELETE FROM news_impacts WHERE published_at < ?1";
pub const EXPIRE_TOPICS: &str = "DELETE FROM news_topics WHERE published_at < ?1";
pub const EXPIRE_ARTICLES: &str = "DELETE FROM news_articles WHERE published_at < ?1";

/// The statements by name, for the harness.
pub const EXPORTED: [(&str, &str); 32] = [
    ("news_known", KNOWN),
    ("news_save_articles", SAVE_ARTICLES),
    ("news_save_topics", SAVE_TOPICS),
    ("news_save_impacts", SAVE_IMPACTS),
    ("news_save_source", SAVE_SOURCE),
    ("news_articles", ARTICLES),
    ("news_articles_by_market", ARTICLES_BY_MARKET),
    ("news_articles_by_markets", ARTICLES_BY_MARKETS),
    ("news_articles_by_category", ARTICLES_BY_CATEGORY),
    ("news_article", ARTICLE),
    ("news_impacts_in", IMPACTS_IN),
    ("news_topics_in", TOPICS_IN),
    ("news_expire_impacts", EXPIRE_IMPACTS),
    ("news_expire_topics", EXPIRE_TOPICS),
    ("news_expire_articles", EXPIRE_ARTICLES),
    ("intel_save_state", SAVE_STATE),
    ("cot_save_weeks", SAVE_WEEKS),
    ("cot_weeks", WEEKS),
    ("cot_expire_weeks", EXPIRE_WEEKS),
    ("stats_save", SAVE_STATS),
    ("stats_all", ALL_STATS),
    ("funding_save", SAVE_FUNDING),
    ("funding_history", FUNDING),
    ("funding_summaries", FUNDING_SUMMARIES),
    ("meetings_save", SAVE_MEETINGS),
    ("meetings_all", MEETINGS),
    ("economic_save_events", SAVE_ECONOMIC_EVENTS),
    ("economic_events", ECONOMIC_EVENTS),
    ("economic_event_history", ECONOMIC_EVENT_HISTORY),
    ("economic_countries", ECONOMIC_COUNTRIES),
    ("economic_expire_events", EXPIRE_ECONOMIC_EVENTS),
    ("intel_source_state", SOURCE_STATE),
];
