-- Market context beside the news (ADR 0020): every source's state in one table, the weekly
-- futures positioning Dexera follows, and the statistics it computes from its own candles.

-- Every source keeps its state here, whatever its kind: news feeds, positioning reports and the
-- statistics runs. `day_items` counts what it stored on UTC day `day`; `cursor` is how far it has
-- read, in the kind's own terms (the latest report date stored, the last market computed).
ALTER TABLE news_sources RENAME TO intel_sources;
ALTER TABLE intel_sources RENAME COLUMN day_articles TO day_items;
ALTER TABLE intel_sources ADD COLUMN cursor TEXT;

-- One futures market's week: open interest and each trader group's [long, short] as a JSON array
-- in its report family's order (`ReportFamily::groups`). A week a year has a dozen rows; reads take
-- every market's last three years at once.
CREATE TABLE cot_reports (
  market TEXT NOT NULL,
  report_date INTEGER NOT NULL,
  open_interest INTEGER NOT NULL,
  positions TEXT NOT NULL,
  ingested_at INTEGER NOT NULL,
  PRIMARY KEY (market, report_date)
) WITHOUT ROWID;

-- One tracked market's statistics (`stats::MarketStats` as JSON), replaced each time they are
-- computed.
CREATE TABLE intel_market_stats (
  instrument TEXT PRIMARY KEY,
  computed_at INTEGER NOT NULL,
  detail TEXT NOT NULL
) WITHOUT ROWID;
