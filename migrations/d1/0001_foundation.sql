-- Dexera D1 application foundation. Append migrations after production use.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_metadata (
  component TEXT PRIMARY KEY,
  schema_version TEXT NOT NULL,
  applied_at TEXT NOT NULL CHECK (applied_at GLOB '????-??-??T??:??:??.???Z')
);

INSERT OR IGNORE INTO schema_metadata (component, schema_version, applied_at)
VALUES ('application', '1.0.0', '2026-07-29T00:00:00.000Z');
