-- Append-only ingestion attempt metadata and immutable manifest lineage.
-- R2 owns immutable batch and manifest bytes; D1 stores contract-safe references only.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ingestion_attempts (
  attempt_id TEXT PRIMARY KEY CHECK (length(trim(attempt_id)) > 0),
  schema_version TEXT NOT NULL CHECK (schema_version = '1.0.0'),
  stream_id TEXT NOT NULL CHECK (length(trim(stream_id)) > 0),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) > 0),
  attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
  source_id TEXT CHECK (
    source_id IS NULL
    OR source_id GLOB 'fixture:*'
    OR source_id GLOB 'source:*'
  ),
  source_batch_id TEXT CHECK (
    source_batch_id IS NULL OR source_batch_id GLOB 'source-batch:*'
  ),
  batch_id TEXT CHECK (batch_id IS NULL OR batch_id GLOB 'batch:*'),
  outcome TEXT NOT NULL CHECK (outcome IN ('accepted', 'quarantined', 'rejected', 'failed')),
  validation_status TEXT CHECK (
    validation_status IS NULL
    OR validation_status IN ('accepted', 'quarantined', 'rejected')
  ),
  availability TEXT CHECK (
    availability IS NULL
    OR availability IN ('available', 'market_closed', 'unavailable')
  ),
  completeness TEXT CHECK (
    completeness IS NULL OR completeness IN ('complete', 'partial', 'empty')
  ),
  freshness TEXT CHECK (
    freshness IS NULL OR freshness IN ('fresh', 'delayed', 'stale', 'not_applicable')
  ),
  expected_instrument_count INTEGER CHECK (
    expected_instrument_count IS NULL
    OR expected_instrument_count BETWEEN 1 AND 28
  ),
  accepted_instrument_count INTEGER CHECK (
    accepted_instrument_count IS NULL
    OR accepted_instrument_count BETWEEN 0 AND 28
  ),
  normalized_bar_count INTEGER CHECK (
    normalized_bar_count IS NULL
    OR normalized_bar_count BETWEEN 0 AND 40320
  ),
  failure_code TEXT CHECK (
    failure_code IS NULL
    OR (
      length(failure_code) > 0
      AND failure_code NOT GLOB '*[^A-Z0-9_]*'
    )
  ),
  started_at TEXT NOT NULL CHECK (started_at GLOB '????-??-??T??:??:??.???Z'),
  completed_at TEXT NOT NULL CHECK (completed_at GLOB '????-??-??T??:??:??.???Z'),
  normalized_at TEXT CHECK (
    normalized_at IS NULL OR normalized_at GLOB '????-??-??T??:??:??.???Z'
  ),
  manifest_id TEXT UNIQUE CHECK (
    manifest_id IS NULL
    OR (
      length(manifest_id) = 80
      AND manifest_id GLOB 'manifest:sha256:*'
      AND substr(manifest_id, 17) NOT GLOB '*[^0-9a-f]*'
    )
  ),
  manifest_object_id TEXT CHECK (
    manifest_object_id IS NULL
    OR (
      length(manifest_object_id) = 78
      AND manifest_object_id GLOB 'object:sha256:*'
      AND substr(manifest_object_id, 15) NOT GLOB '*[^0-9a-f]*'
    )
  ),
  manifest_schema_version TEXT CHECK (
    manifest_schema_version IS NULL OR manifest_schema_version = '1.0.0'
  ),
  manifest_layout_version TEXT CHECK (
    manifest_layout_version IS NULL OR manifest_layout_version = 'v1'
  ),
  manifest_key TEXT CHECK (
    manifest_key IS NULL
    OR (
      length(manifest_key) = 88
      AND manifest_key GLOB 'v1/manifests/????/??/??/*'
      AND substr(manifest_key, 25) NOT GLOB '*[^0-9a-f]*'
    )
  ),
  manifest_content_hash TEXT CHECK (
    manifest_content_hash IS NULL
    OR (
      length(manifest_content_hash) = 71
      AND manifest_content_hash GLOB 'sha256:*'
      AND substr(manifest_content_hash, 8) NOT GLOB '*[^0-9a-f]*'
    )
  ),
  manifest_content_type TEXT CHECK (
    manifest_content_type IS NULL OR length(trim(manifest_content_type)) > 0
  ),
  manifest_encoding TEXT CHECK (
    manifest_encoding IS NULL OR manifest_encoding IN ('identity', 'gzip', 'zstd')
  ),
  manifest_byte_length INTEGER CHECK (
    manifest_byte_length IS NULL OR manifest_byte_length >= 1
  ),
  manifest_revision INTEGER CHECK (manifest_revision IS NULL OR manifest_revision >= 1),
  manifest_created_at TEXT CHECK (
    manifest_created_at IS NULL
    OR manifest_created_at GLOB '????-??-??T??:??:??.???Z'
  ),
  supersedes_manifest_id TEXT CHECK (
    supersedes_manifest_id IS NULL
    OR (
      length(supersedes_manifest_id) = 80
      AND supersedes_manifest_id GLOB 'manifest:sha256:*'
      AND substr(supersedes_manifest_id, 17) NOT GLOB '*[^0-9a-f]*'
    )
  ),
  UNIQUE (idempotency_key, attempt_number),
  FOREIGN KEY (supersedes_manifest_id) REFERENCES ingestion_attempts (manifest_id),
  CHECK (completed_at >= started_at),
  CHECK (
    (validation_status IS NULL
      AND availability IS NULL
      AND completeness IS NULL
      AND freshness IS NULL
      AND expected_instrument_count IS NULL
      AND accepted_instrument_count IS NULL
      AND normalized_bar_count IS NULL)
    OR
    (validation_status IS NOT NULL
      AND availability IS NOT NULL
      AND completeness IS NOT NULL
      AND freshness IS NOT NULL
      AND expected_instrument_count IS NOT NULL
      AND accepted_instrument_count IS NOT NULL
      AND normalized_bar_count IS NOT NULL
      AND accepted_instrument_count <= expected_instrument_count)
  ),
  CHECK (
    (outcome = 'accepted' AND validation_status = 'accepted' AND failure_code IS NULL)
    OR (outcome = 'quarantined' AND validation_status = 'quarantined' AND failure_code IS NULL)
    OR (outcome = 'rejected' AND validation_status = 'rejected' AND failure_code IS NULL)
    OR (outcome = 'failed' AND failure_code IS NOT NULL)
  ),
  CHECK (
    (outcome = 'accepted'
      AND source_id IS NOT NULL
      AND source_batch_id IS NOT NULL
      AND batch_id IS NOT NULL
      AND normalized_at IS NOT NULL
      AND manifest_id IS NOT NULL
      AND manifest_object_id IS NOT NULL
      AND manifest_schema_version IS NOT NULL
      AND manifest_layout_version IS NOT NULL
      AND manifest_key IS NOT NULL
      AND manifest_content_hash IS NOT NULL
      AND manifest_content_type IS NOT NULL
      AND manifest_encoding IS NOT NULL
      AND manifest_byte_length IS NOT NULL
      AND manifest_revision IS NOT NULL
      AND manifest_created_at IS NOT NULL)
    OR
    (outcome <> 'accepted'
      AND manifest_id IS NULL
      AND manifest_object_id IS NULL
      AND manifest_schema_version IS NULL
      AND manifest_layout_version IS NULL
      AND manifest_key IS NULL
      AND manifest_content_hash IS NULL
      AND manifest_content_type IS NULL
      AND manifest_encoding IS NULL
      AND manifest_byte_length IS NULL
      AND manifest_revision IS NULL
      AND manifest_created_at IS NULL
      AND supersedes_manifest_id IS NULL)
  ),
  CHECK (
    manifest_revision IS NULL
    OR (manifest_revision = 1 AND supersedes_manifest_id IS NULL)
    OR (manifest_revision > 1 AND supersedes_manifest_id IS NOT NULL)
  ),
  CHECK (
    manifest_content_hash IS NULL
    OR (
      manifest_object_id = 'object:' || manifest_content_hash
      AND manifest_key = (
        'v1/manifests/'
        || replace(substr(manifest_created_at, 1, 10), '-', '/')
        || '/'
        || substr(manifest_content_hash, 8)
      )
    )
  ),
  CHECK (manifest_id IS NULL OR manifest_id <> supersedes_manifest_id)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS ingestion_attempts_one_accepted_idempotency
ON ingestion_attempts (idempotency_key)
WHERE outcome = 'accepted';

CREATE UNIQUE INDEX IF NOT EXISTS ingestion_attempts_one_accepted_batch
ON ingestion_attempts (batch_id)
WHERE outcome = 'accepted';

CREATE UNIQUE INDEX IF NOT EXISTS ingestion_attempts_one_revision
ON ingestion_attempts (source_batch_id, manifest_revision)
WHERE outcome = 'accepted';

CREATE UNIQUE INDEX IF NOT EXISTS ingestion_attempts_one_successor
ON ingestion_attempts (supersedes_manifest_id)
WHERE outcome = 'accepted' AND supersedes_manifest_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ingestion_attempts_latest_stream
ON ingestion_attempts (stream_id, completed_at DESC);

CREATE TRIGGER IF NOT EXISTS ingestion_attempts_validate_supersession
BEFORE INSERT ON ingestion_attempts
WHEN NEW.outcome = 'accepted' AND NEW.manifest_revision > 1
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM ingestion_attempts AS predecessor
    WHERE predecessor.manifest_id = NEW.supersedes_manifest_id
      AND predecessor.outcome = 'accepted'
      AND predecessor.source_batch_id = NEW.source_batch_id
      AND predecessor.manifest_revision = NEW.manifest_revision - 1
  ) THEN RAISE(ABORT, 'ingestion manifest supersession must reference the prior accepted revision') END;
END;

CREATE TRIGGER IF NOT EXISTS ingestion_attempts_no_update
BEFORE UPDATE ON ingestion_attempts
BEGIN
  SELECT RAISE(ABORT, 'ingestion attempts are append-only');
END;

CREATE TRIGGER IF NOT EXISTS ingestion_attempts_no_delete
BEFORE DELETE ON ingestion_attempts
BEGIN
  SELECT RAISE(ABORT, 'ingestion attempts are append-only');
END;
