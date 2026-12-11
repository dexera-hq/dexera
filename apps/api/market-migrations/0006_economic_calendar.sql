-- Economic calendar releases ingested from the configured calendar source (ADR 0027).
-- Each row stores one occurrence keyed by its provider occurrence id; unchanged occurrences
-- are skipped on upsert so repeated syncs write zero rows.

CREATE TABLE intel_economic_events (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  at_ms INTEGER NOT NULL,
  country TEXT NOT NULL,
  currency TEXT NOT NULL,
  importance TEXT NOT NULL,
  sector TEXT NOT NULL,
  detail TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Time-ordered span reads for the calendar table and month board.
CREATE INDEX intel_economic_events_at ON intel_economic_events (at_ms, id);

-- Per-series fallback reads for the event detail dialog.
CREATE INDEX intel_economic_events_series ON intel_economic_events (event_id, at_ms);
