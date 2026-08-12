-- Last-good ingestion pointers guarded by accepted attempt state.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ingestion_current_pointers (
  stream_id TEXT PRIMARY KEY CHECK (length(trim(stream_id)) > 0),
  schema_version TEXT NOT NULL CHECK (schema_version = '1.0.0'),
  accepted_attempt_id TEXT NOT NULL UNIQUE,
  updated_at TEXT NOT NULL CHECK (updated_at GLOB '????-??-??T??:??:??.???Z'),
  FOREIGN KEY (accepted_attempt_id) REFERENCES ingestion_attempts (attempt_id)
) STRICT;

CREATE TRIGGER IF NOT EXISTS ingestion_current_pointers_validate_insert
BEFORE INSERT ON ingestion_current_pointers
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM ingestion_attempts AS accepted
    WHERE accepted.attempt_id = NEW.accepted_attempt_id
      AND accepted.outcome = 'accepted'
      AND accepted.stream_id = NEW.stream_id
      AND accepted.completed_at <= NEW.updated_at
  ) THEN RAISE(ABORT, 'current pointer must reference an accepted attempt in the same stream') END;
END;

CREATE TRIGGER IF NOT EXISTS ingestion_current_pointers_validate_update
BEFORE UPDATE ON ingestion_current_pointers
BEGIN
  SELECT CASE WHEN NEW.stream_id <> OLD.stream_id OR NEW.schema_version <> OLD.schema_version
    THEN RAISE(ABORT, 'current pointer identity and schema version are immutable') END;
  SELECT CASE WHEN NEW.accepted_attempt_id = OLD.accepted_attempt_id
      AND NEW.updated_at <> OLD.updated_at
    THEN RAISE(ABORT, 'repeated current pointer advancement must be a no-op') END;
  SELECT CASE WHEN NEW.accepted_attempt_id <> OLD.accepted_attempt_id
      AND NEW.updated_at < OLD.updated_at
    THEN RAISE(ABORT, 'current pointer update time cannot move backward') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM ingestion_attempts AS accepted
    WHERE accepted.attempt_id = NEW.accepted_attempt_id
      AND accepted.outcome = 'accepted'
      AND accepted.stream_id = NEW.stream_id
      AND accepted.completed_at <= NEW.updated_at
  ) THEN RAISE(ABORT, 'current pointer must reference an accepted attempt in the same stream') END;
  SELECT CASE WHEN NEW.accepted_attempt_id <> OLD.accepted_attempt_id AND NOT EXISTS (
    SELECT 1
    FROM ingestion_attempts AS next_attempt
    JOIN ingestion_attempts AS previous_attempt
      ON previous_attempt.attempt_id = OLD.accepted_attempt_id
    WHERE next_attempt.attempt_id = NEW.accepted_attempt_id
      AND next_attempt.completed_at > previous_attempt.completed_at
  ) THEN RAISE(ABORT, 'current pointer cannot move backward') END;
END;

CREATE TRIGGER IF NOT EXISTS ingestion_current_pointers_no_delete
BEFORE DELETE ON ingestion_current_pointers
BEGIN
  SELECT RAISE(ABORT, 'current pointers cannot be deleted');
END;

INSERT OR IGNORE INTO schema_metadata (component, schema_version, applied_at)
VALUES ('ingestion_ledger', '1.0.0', '2026-08-12T00:02:00.000Z');
