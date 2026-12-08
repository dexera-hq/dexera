-- News Dexera ingests (ADR 0019): only what each source's licence lets it keep, plus what Dexera
-- derives. Stored market data, so it lives beside the candles and away from account backups.

-- One row per source: how its latest run went, the validators of the last document read, and how
-- many articles it stored on UTC day `day`, which a daily cap bounds.
CREATE TABLE news_sources (
  source TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  etag TEXT,
  last_modified TEXT,
  checked_at INTEGER,
  changed_at INTEGER,
  failures INTEGER NOT NULL DEFAULT 0,
  day INTEGER NOT NULL DEFAULT 0,
  day_articles INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- `categories` holds the category set as bits (`NewsCategory::bit`) for filtering; `detail` is
-- Dexera's own JSON: the categories in order, impacts, terms and provenance.
CREATE TABLE news_articles (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  url TEXT NOT NULL,
  headline TEXT NOT NULL,
  summary TEXT NOT NULL,
  author TEXT,
  section TEXT,
  published_at INTEGER NOT NULL,
  ingested_at INTEGER NOT NULL,
  categories INTEGER NOT NULL,
  detail TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX news_articles_published ON news_articles (published_at, id);
CREATE INDEX news_articles_source ON news_articles (source, published_at);

-- Each category an article is in, so one category pages by index and the overview counts by time.
CREATE TABLE news_topics (
  category TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  article TEXT NOT NULL,
  PRIMARY KEY (category, published_at, article)
) WITHOUT ROWID;
CREATE INDEX news_topics_published ON news_topics (published_at);

-- Each market an article may influence, so one market pages by index and the overview reads a
-- window of them.
CREATE TABLE news_impacts (
  instrument TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  article TEXT NOT NULL,
  direction TEXT NOT NULL,
  strength TEXT NOT NULL,
  PRIMARY KEY (instrument, published_at, article)
) WITHOUT ROWID;
CREATE INDEX news_impacts_published ON news_impacts (published_at);
