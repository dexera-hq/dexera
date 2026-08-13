export function sqlString(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

export function acceptedAttempt({
  attemptId,
  idempotencyKey,
  attemptNumber = 1,
  streamId = "fx:universe",
  sourceBatchId,
  batchId,
  digest,
  manifestObjectDigest = digest,
  manifestKeyDigest = digest,
  completedAt,
  normalizedAt,
  revision = 1,
  supersedesManifestId,
  freshness = "fresh",
  // Seeds that run before the coverage migration cannot reference its table yet.
  withCoverage = true,
}) {
  const values = [
    attemptId,
    "1.0.0",
    streamId,
    idempotencyKey,
    attemptNumber,
    "fixture:licensed-safe:synthetic-fx-v1",
    sourceBatchId,
    batchId,
    "accepted",
    "accepted",
    "available",
    "complete",
    freshness,
    28,
    28,
    28,
    null,
    "2026-08-12T08:00:00.000Z",
    completedAt,
    normalizedAt,
    `manifest:sha256:${digest}`,
    `object:sha256:${manifestObjectDigest}`,
    "1.0.0",
    "v1",
    `v1/manifests/2026/08/12/${manifestKeyDigest}`,
    `sha256:${digest}`,
    "application/json",
    "identity",
    128,
    revision,
    completedAt,
    supersedesManifestId ?? null,
  ];
  const serialized = values.map((value) => {
    if (value === null) {
      return "NULL";
    }
    if (typeof value === "number") {
      return String(value);
    }
    return sqlString(value);
  });

  return `
    INSERT INTO ingestion_attempts (
      attempt_id, schema_version, stream_id, idempotency_key, attempt_number,
      source_id, source_batch_id, batch_id, outcome, validation_status,
      availability, completeness, freshness, expected_instrument_count,
      accepted_instrument_count, normalized_bar_count, failure_code,
      started_at, completed_at, normalized_at, manifest_id, manifest_object_id,
      manifest_schema_version, manifest_layout_version, manifest_key,
      manifest_content_hash, manifest_content_type, manifest_encoding,
      manifest_byte_length, manifest_revision, manifest_created_at, supersedes_manifest_id
    ) VALUES (${serialized.join(", ")});
    ${
      withCoverage
        ? `INSERT OR IGNORE INTO ingestion_attempt_observations
             (attempt_id, schema_version, data_through_at, data_through_basis)
           VALUES (${sqlString(attemptId)}, '1.0.0', ${sqlString(normalizedAt)}, 'observed');`
        : ""
    }
  `;
}

export function terminalAttempt({
  attemptId,
  idempotencyKey,
  attemptNumber,
  outcome,
  validationStatus,
  failureCode,
  completedAt,
}) {
  const hasValidation = validationStatus !== null;
  return `
    INSERT INTO ingestion_attempts (
      attempt_id, schema_version, stream_id, idempotency_key, attempt_number,
      outcome, validation_status, availability, completeness, freshness,
      expected_instrument_count, accepted_instrument_count, normalized_bar_count,
      failure_code, started_at, completed_at
    ) VALUES (
      ${sqlString(attemptId)}, '1.0.0', 'fx:universe', ${sqlString(idempotencyKey)},
      ${attemptNumber}, ${sqlString(outcome)},
      ${validationStatus === null ? "NULL" : sqlString(validationStatus)},
      ${hasValidation ? "'unavailable', 'empty', 'not_applicable', 28, 0, 0" : "NULL, NULL, NULL, NULL, NULL, NULL"},
      ${failureCode === null ? "NULL" : sqlString(failureCode)},
      '2026-08-12T08:00:00.000Z', ${sqlString(completedAt)}
    );
  `;
}
