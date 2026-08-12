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
  occurrence_count INTEGER NOT NULL CHECK (occurrence_count >= 1),
  PRIMARY KEY (attempt_id, finding_code),
  FOREIGN KEY (attempt_id) REFERENCES ingestion_attempts (attempt_id)
);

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
