-- Observation coverage for accepted ingestion attempts.
-- Freshness must be graded from the observations a batch actually covers, not from the
-- later instants at which it was normalized or committed. This records the data-through
-- instant: the oldest observation end across the instruments that carry bars, which is the
-- same anchor `market-core`-bound normalization uses to grade batch freshness.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ingestion_attempt_observations (
  attempt_id TEXT PRIMARY KEY,
  schema_version TEXT NOT NULL CHECK (schema_version = '1.0.0'),
  data_through_at TEXT NOT NULL CHECK (data_through_at GLOB '????-??-??T??:??:??.???Z'),
  FOREIGN KEY (attempt_id) REFERENCES ingestion_attempts (attempt_id)
) STRICT;

CREATE TRIGGER IF NOT EXISTS ingestion_attempt_observations_validate_insert
BEFORE INSERT ON ingestion_attempt_observations
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM ingestion_attempts AS attempt
    WHERE attempt.attempt_id = NEW.attempt_id
      AND attempt.outcome = 'accepted'
      AND attempt.normalized_at IS NOT NULL
  ) THEN RAISE(ABORT, 'observation coverage requires an accepted normalized attempt') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1
    FROM ingestion_attempts AS attempt
    WHERE attempt.attempt_id = NEW.attempt_id
      AND attempt.normalized_at < NEW.data_through_at
  ) THEN RAISE(ABORT, 'observation coverage cannot extend past normalization') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1
    FROM ingestion_attempts AS attempt
    WHERE attempt.attempt_id = NEW.attempt_id
      AND attempt.freshness = 'not_applicable'
  ) THEN RAISE(ABORT, 'a batch without usable observations has no data-through instant') END;
END;

CREATE TRIGGER IF NOT EXISTS ingestion_attempt_observations_no_update
BEFORE UPDATE ON ingestion_attempt_observations
BEGIN
  SELECT RAISE(ABORT, 'observation coverage is append-only');
END;

CREATE TRIGGER IF NOT EXISTS ingestion_attempt_observations_no_delete
BEFORE DELETE ON ingestion_attempt_observations
BEGIN
  SELECT RAISE(ABORT, 'observation coverage is append-only');
END;

INSERT OR IGNORE INTO schema_metadata (component, schema_version, applied_at)
VALUES ('ingestion_observations', '1.0.0', '2026-08-12T00:03:00.000Z');
