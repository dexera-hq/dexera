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
  -- `observed` is read from the batch's own bars. `estimated_lower_bound` is reconstructed
  -- from a recorded grade and is only guaranteed to be at or before the real instant, so it
  -- can never make data look fresher than it was.
  data_through_basis TEXT NOT NULL CHECK (
    data_through_basis IN ('observed', 'estimated_lower_bound')
  ),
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

-- Backfill attempts accepted before coverage was recorded. Their bars live in R2 and a
-- migration cannot read them, so the instant is reconstructed from the grade the ledger
-- already holds and is marked as a bound rather than an observation.
--
-- Only `fresh` and `delayed` have a usable bound: their grade caps how old the newest bar
-- could have been, so the category's oldest edge is at or before the real instant. `stale`
-- has no lower edge — the real observation may be arbitrarily older — so no finite value can
-- be guaranteed safe and those attempts are deliberately left uncovered. The read route
-- reports them as unknown coverage instead of inventing a timestamp.
INSERT OR IGNORE INTO ingestion_attempt_observations
  (attempt_id, schema_version, data_through_at, data_through_basis)
SELECT
  attempt.attempt_id,
  '1.0.0',
  strftime(
    '%Y-%m-%dT%H:%M:%fZ',
    attempt.normalized_at,
    CASE attempt.freshness WHEN 'fresh' THEN '-120 seconds' ELSE '-900 seconds' END
  ),
  'estimated_lower_bound'
FROM ingestion_attempts AS attempt
WHERE attempt.outcome = 'accepted'
  AND attempt.normalized_at IS NOT NULL
  AND attempt.freshness IN ('fresh', 'delayed');

-- A graded batch may not newly become the current pointer without coverage, so freshness can
-- never be re-graded from a missing anchor regardless of which writer advances the pointer.
-- Pointers already advanced before this migration keep their row untouched; the read route
-- reports their coverage as unknown rather than guessing.
CREATE TRIGGER IF NOT EXISTS ingestion_current_pointers_require_coverage_insert
BEFORE INSERT ON ingestion_current_pointers
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1
    FROM ingestion_attempts AS accepted
    WHERE accepted.attempt_id = NEW.accepted_attempt_id
      AND accepted.freshness <> 'not_applicable'
      AND NOT EXISTS (
        SELECT 1
        FROM ingestion_attempt_observations AS coverage
        WHERE coverage.attempt_id = accepted.attempt_id
      )
  ) THEN RAISE(ABORT, 'a graded batch cannot become current without observation coverage') END;
END;

CREATE TRIGGER IF NOT EXISTS ingestion_current_pointers_require_coverage_update
BEFORE UPDATE ON ingestion_current_pointers
BEGIN
  -- Only a genuine move is checked. Repeated advancement stays an idempotent no-op, so a
  -- pointer left uncovered by the backfill remains serviceable instead of becoming unwritable.
  SELECT CASE WHEN NEW.accepted_attempt_id <> OLD.accepted_attempt_id AND EXISTS (
    SELECT 1
    FROM ingestion_attempts AS accepted
    WHERE accepted.attempt_id = NEW.accepted_attempt_id
      AND accepted.freshness <> 'not_applicable'
      AND NOT EXISTS (
        SELECT 1
        FROM ingestion_attempt_observations AS coverage
        WHERE coverage.attempt_id = accepted.attempt_id
      )
  ) THEN RAISE(ABORT, 'a graded batch cannot become current without observation coverage') END;
END;

INSERT OR IGNORE INTO schema_metadata (component, schema_version, applied_at)
VALUES ('ingestion_observations', '1.0.0', '2026-08-12T00:03:00.000Z');
