-- What the ingester and the API need to know without reading the catalog or every sync record
-- (docs/plans/active/stream-reads.md).

-- One row. `catalog` moves on whenever the stored catalog changes, so a cached one is read again
-- only then. `complete` is the history mode (`HistoryMode`) whose every listed market and interval
-- has a sync record, if any: the copies that are due can then be found by index.
CREATE TABLE market_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  catalog INTEGER NOT NULL DEFAULT 1,
  complete TEXT
);
INSERT INTO market_state (id) VALUES (1);

-- A delisted market's sync records are paused: they stay the oldest, and an index without them
-- keeps every run from reading past them.
ALTER TABLE market_syncs ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
UPDATE market_syncs SET paused = 1
  WHERE instrument IN (SELECT id FROM market_instruments WHERE listed = 0);
CREATE INDEX market_syncs_due ON market_syncs (interval, synced_at) WHERE paused = 0;
