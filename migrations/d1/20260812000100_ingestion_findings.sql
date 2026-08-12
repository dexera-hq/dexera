-- Append-only safe validation finding summaries for ingestion attempts.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ingestion_attempt_findings (
  attempt_id TEXT NOT NULL,
  schema_version TEXT NOT NULL CHECK (schema_version = '1.0.0'),
  finding_code TEXT NOT NULL CHECK (
    finding_code IN (
      'SCHEMA_INVALID',
      'UNKNOWN_FIELD',
      'LICENSING_AMBIGUOUS',
      'LICENSING_RESTRICTED',
      'BATCH_OVERSIZED',
      'TIMESTAMP_INVALID',
      'SYMBOL_INVALID',
      'INSTRUMENT_ID_INVALID',
      'DECIMAL_INVALID',
      'OHLC_INVALID',
      'DUPLICATE_BAR',
      'OUT_OF_ORDER_BAR',
      'LATE_BAR',
      'BAR_GAP',
      'PARTIAL_BATCH',
      'STALE_BATCH',
      'MARKET_CLOSED',
      'SOURCE_UNAVAILABLE',
      'STATE_INVALID'
    )
  ),
  occurrence_count INTEGER NOT NULL CHECK (occurrence_count BETWEEN 1 AND 40960),
  PRIMARY KEY (attempt_id, finding_code),
  FOREIGN KEY (attempt_id) REFERENCES ingestion_attempts (attempt_id)
) STRICT;

CREATE VIEW IF NOT EXISTS ingestion_attempt_finding_counts AS
SELECT
  attempt.attempt_id,
  attempt.schema_version,
  coalesce(sum(finding.occurrence_count), 0) AS finding_count
FROM ingestion_attempts AS attempt
LEFT JOIN ingestion_attempt_findings AS finding
  ON finding.attempt_id = attempt.attempt_id
GROUP BY attempt.attempt_id, attempt.schema_version;

CREATE TRIGGER IF NOT EXISTS ingestion_attempt_findings_validate_insert
BEFORE INSERT ON ingestion_attempt_findings
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM ingestion_attempts AS attempt
    WHERE attempt.attempt_id = NEW.attempt_id
      AND attempt.validation_status IS NOT NULL
  ) THEN RAISE(ABORT, 'ingestion findings require an attempt with validation results') END;
  SELECT CASE WHEN NEW.occurrence_count + coalesce((
    SELECT sum(existing.occurrence_count)
    FROM ingestion_attempt_findings AS existing
    WHERE existing.attempt_id = NEW.attempt_id
  ), 0) > 40960
  THEN RAISE(ABORT, 'ingestion finding count exceeds the contract maximum') END;
END;

CREATE TRIGGER IF NOT EXISTS ingestion_attempt_findings_no_update
BEFORE UPDATE ON ingestion_attempt_findings
BEGIN
  SELECT RAISE(ABORT, 'ingestion attempt findings are append-only');
END;

CREATE TRIGGER IF NOT EXISTS ingestion_attempt_findings_no_delete
BEFORE DELETE ON ingestion_attempt_findings
BEGIN
  SELECT RAISE(ABORT, 'ingestion attempt findings are append-only');
END;
