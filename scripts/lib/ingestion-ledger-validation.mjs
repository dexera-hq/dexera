import assert from "node:assert/strict";
import { acceptedAttempt, sqlString, terminalAttempt } from "./ingestion-ledger-validation-sql.mjs";

const EXPECTED_SCHEMA_OBJECTS = [
  ["index", "ingestion_attempts_latest_stream"],
  ["index", "ingestion_attempts_one_accepted_batch"],
  ["index", "ingestion_attempts_one_accepted_idempotency"],
  ["index", "ingestion_attempts_one_revision"],
  ["index", "ingestion_attempts_one_successor"],
  ["table", "ingestion_attempt_findings"],
  ["table", "ingestion_attempts"],
  ["table", "ingestion_current_pointers"],
  ["trigger", "ingestion_attempt_findings_no_delete"],
  ["trigger", "ingestion_attempt_findings_no_update"],
  ["trigger", "ingestion_attempts_no_delete"],
  ["trigger", "ingestion_attempts_no_update"],
  ["trigger", "ingestion_attempts_validate_supersession"],
  ["trigger", "ingestion_current_pointers_no_delete"],
  ["trigger", "ingestion_current_pointers_validate_insert"],
  ["trigger", "ingestion_current_pointers_validate_update"],
].map(([type, name]) => ({ type, name }));

export function assertIngestionLedgerSchema(database) {
  const names = EXPECTED_SCHEMA_OBJECTS.map(({ name }) => sqlString(name)).join(", ");
  const actualObjects = database.queryRows(
    `SELECT type, name FROM sqlite_master WHERE name IN (${names}) ORDER BY type, name`,
  );
  assert.deepEqual(actualObjects, EXPECTED_SCHEMA_OBJECTS);
}

export function assertPersistedLedgerState(database) {
  assert.deepEqual(
    database.queryRows(`
      SELECT
        (SELECT count(*) FROM ingestion_attempts) AS attempts,
        (SELECT accepted_attempt_id FROM ingestion_current_pointers WHERE stream_id = 'fx:universe') AS current_attempt
    `),
    [{ attempts: 4, current_attempt: "attempt:accepted-correction:1" }],
  );
}

export function validateIngestionLedgerBehavior(database) {
  const baseDigest = "a".repeat(64);
  const correctionDigest = "b".repeat(64);
  const duplicateDigest = "c".repeat(64);
  const baseManifestId = `manifest:sha256:${baseDigest}`;

  database.execute(
    acceptedAttempt({
      attemptId: "attempt:accepted:1",
      idempotencyKey: "ingest-universe:2026-08-12T08:00",
      sourceBatchId: "source-batch:licensed-safe:20260812t0800z",
      batchId: "batch:licensed-safe:20260812t0800z",
      digest: baseDigest,
      completedAt: "2026-08-12T08:00:03.000Z",
      normalizedAt: "2026-08-12T08:00:02.000Z",
    }),
    "recording an accepted ingestion attempt",
  );
  database.execute(
    `
      INSERT INTO ingestion_attempt_findings
        (attempt_id, schema_version, finding_code, occurrence_count)
      VALUES ('attempt:accepted:1', '1.0.0', 'PARTIAL_BATCH', 1);
      INSERT INTO ingestion_current_pointers
        (stream_id, schema_version, accepted_attempt_id, updated_at)
      VALUES ('fx:universe', '1.0.0', 'attempt:accepted:1', '2026-08-12T08:00:04.000Z');
    `,
    "advancing the first last-good pointer",
  );

  database.execute(
    terminalAttempt({
      attemptId: "attempt:failed:2",
      idempotencyKey: "ingest-universe:2026-08-12T08:00",
      attemptNumber: 2,
      outcome: "failed",
      validationStatus: null,
      failureCode: "STORAGE_UNAVAILABLE",
      completedAt: "2026-08-12T08:00:05.000Z",
    }),
    "recording a failed retry with an existing idempotency key",
  );
  database.execute(
    terminalAttempt({
      attemptId: "attempt:quarantined:1",
      idempotencyKey: "ingest-universe:2026-08-12T08:01",
      attemptNumber: 1,
      outcome: "quarantined",
      validationStatus: "quarantined",
      failureCode: null,
      completedAt: "2026-08-12T08:01:03.000Z",
    }),
    "recording a quarantined attempt",
  );

  database.expectFailure(
    acceptedAttempt({
      attemptId: "attempt:duplicate-idempotency:3",
      idempotencyKey: "ingest-universe:2026-08-12T08:00",
      attemptNumber: 3,
      sourceBatchId: "source-batch:licensed-safe:duplicate-idempotency",
      batchId: "batch:licensed-safe:duplicate-idempotency",
      digest: duplicateDigest,
      completedAt: "2026-08-12T08:02:03.000Z",
      normalizedAt: "2026-08-12T08:02:02.000Z",
    }),
    "a second accepted attempt for one idempotency key",
  );
  database.expectFailure(
    acceptedAttempt({
      attemptId: "attempt:duplicate-manifest:1",
      idempotencyKey: "ingest-universe:duplicate-manifest",
      sourceBatchId: "source-batch:licensed-safe:duplicate-manifest",
      batchId: "batch:licensed-safe:duplicate-manifest",
      digest: baseDigest,
      completedAt: "2026-08-12T08:02:03.000Z",
      normalizedAt: "2026-08-12T08:02:02.000Z",
    }),
    "a duplicate immutable manifest reference",
  );
  database.expectFailure(
    terminalAttempt({
      attemptId: "attempt:unsafe-failure:1",
      idempotencyKey: "ingest-universe:unsafe-failure",
      attemptNumber: 1,
      outcome: "failed",
      validationStatus: null,
      failureCode: "provider returned secret text",
      completedAt: "2026-08-12T08:02:04.000Z",
    }),
    "free-form failure details in the safe-code field",
  );
  database.expectFailure(
    "UPDATE ingestion_current_pointers SET accepted_attempt_id = 'attempt:failed:2', updated_at = '2026-08-12T08:00:06.000Z' WHERE stream_id = 'fx:universe'",
    "a failed attempt replacing last-good state",
  );
  database.expectFailure(
    "UPDATE ingestion_current_pointers SET accepted_attempt_id = 'attempt:quarantined:1', updated_at = '2026-08-12T08:01:04.000Z' WHERE stream_id = 'fx:universe'",
    "a quarantined attempt replacing last-good state",
  );
  database.expectFailure(
    acceptedAttempt({
      attemptId: "attempt:broken-supersession:1",
      idempotencyKey: "ingest-universe:broken-supersession",
      sourceBatchId: "source-batch:licensed-safe:20260812t0800z",
      batchId: "batch:licensed-safe:broken-supersession",
      digest: duplicateDigest,
      completedAt: "2026-08-12T08:03:03.000Z",
      normalizedAt: "2026-08-12T08:03:02.000Z",
      revision: 2,
      supersedesManifestId: `manifest:sha256:${"d".repeat(64)}`,
    }),
    "a broken manifest supersession chain",
  );

  database.execute(
    acceptedAttempt({
      attemptId: "attempt:accepted-correction:1",
      idempotencyKey: "ingest-universe:2026-08-12T08:04:correction",
      sourceBatchId: "source-batch:licensed-safe:20260812t0800z",
      batchId: "batch:licensed-safe:20260812t0800z:correction",
      digest: correctionDigest,
      completedAt: "2026-08-12T08:04:03.000Z",
      normalizedAt: "2026-08-12T08:04:02.000Z",
      revision: 2,
      supersedesManifestId: baseManifestId,
    }),
    "recording a valid manifest correction",
  );
  database.execute(
    "UPDATE ingestion_current_pointers SET accepted_attempt_id = 'attempt:accepted-correction:1', updated_at = '2026-08-12T08:04:04.000Z' WHERE stream_id = 'fx:universe'",
    "advancing last-good state to a valid correction",
  );
  database.execute(
    "UPDATE ingestion_current_pointers SET accepted_attempt_id = accepted_attempt_id, updated_at = updated_at WHERE stream_id = 'fx:universe'",
    "treating repeated pointer advancement as a no-op",
  );
  database.expectFailure(
    "UPDATE ingestion_current_pointers SET accepted_attempt_id = 'attempt:accepted:1', updated_at = '2026-08-12T08:05:00.000Z' WHERE stream_id = 'fx:universe'",
    "a backward current-pointer move",
  );
  database.expectFailure(
    "UPDATE ingestion_attempts SET completed_at = '2026-08-12T08:05:00.000Z' WHERE attempt_id = 'attempt:accepted:1'",
    "mutation of an ingestion attempt",
  );
  database.expectFailure(
    "DELETE FROM ingestion_attempts WHERE attempt_id = 'attempt:accepted:1'",
    "deletion of an ingestion attempt",
  );
  database.expectFailure(
    "DELETE FROM ingestion_attempt_findings WHERE attempt_id = 'attempt:accepted:1'",
    "deletion of an ingestion finding",
  );

  assert.deepEqual(
    database.queryRows(`
      SELECT
        (SELECT count(*) FROM ingestion_attempts) AS attempts,
        (SELECT count(*) FROM ingestion_attempts WHERE outcome = 'accepted') AS accepted,
        (SELECT accepted_attempt_id FROM ingestion_current_pointers WHERE stream_id = 'fx:universe') AS current_attempt
    `),
    [{ attempts: 4, accepted: 2, current_attempt: "attempt:accepted-correction:1" }],
  );
}
