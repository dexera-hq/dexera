import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { D1ValidationDatabase } from "./lib/d1-validation-database.mjs";
import {
  assertIngestionLedgerSchema,
  assertPersistedLedgerState,
  validateIngestionLedgerBehavior,
} from "./lib/ingestion-ledger-validation.mjs";
import { acceptedAttempt } from "./lib/ingestion-ledger-validation-sql.mjs";
import { orderMigrationFiles } from "./lib/migrations.mjs";

const root = path.resolve(import.meta.dirname, "..");
const migrationDirectory = path.join(root, "migrations/d1");
const migrations = orderMigrationFiles(await readdir(migrationDirectory));
const foundationMigration = migrations.at(0);
const ledgerMigrations = migrations.slice(1);

assert.equal(
  foundationMigration,
  "20260729000000_foundation.sql",
  "The representative upgrade must start from the foundation migration",
);
assert.deepEqual(ledgerMigrations, [
  "20260812000000_ingestion_attempts.sql",
  "20260812000100_ingestion_findings.sql",
  "20260812000200_ingestion_current_pointers.sql",
  "20260812000300_ingestion_attempt_observations.sql",
]);

async function withTemporaryDatabase(prefix, validate) {
  const persistence = await mkdtemp(path.join(tmpdir(), prefix));
  const database = new D1ValidationDatabase({ root, migrationDirectory, persistence });
  try {
    await validate(database);
  } finally {
    await rm(persistence, { recursive: true, force: true });
  }
}

await withTemporaryDatabase("dexera-d1-clean-", (database) => {
  database.applyMigrations();
  migrations.forEach((migration) => database.executeFile(migration));
  assertIngestionLedgerSchema(database);
  validateIngestionLedgerBehavior(database);

  migrations.forEach((migration) => database.executeFile(migration));
  assertIngestionLedgerSchema(database);
  assertPersistedLedgerState(database);
});

await withTemporaryDatabase("dexera-d1-upgrade-", (database) => {
  database.executeFile(foundationMigration);
  database.execute(
    `
      INSERT INTO schema_metadata (component, schema_version, applied_at)
      VALUES ('representative_existing_component', '1.0.0', '2026-08-11T23:59:59.000Z')
    `,
    "seeding representative pre-migration metadata",
  );
  ledgerMigrations.forEach((migration) => database.executeFile(migration));
  ledgerMigrations.forEach((migration) => database.executeFile(migration));
  assertIngestionLedgerSchema(database);
  assert.deepEqual(
    database.queryRows("SELECT component, schema_version FROM schema_metadata ORDER BY component"),
    [
      { component: "application", schema_version: "1.0.0" },
      { component: "ingestion_ledger", schema_version: "1.0.0" },
      { component: "ingestion_observations", schema_version: "1.0.0" },
      { component: "representative_existing_component", schema_version: "1.0.0" },
    ],
  );
});

// A database that already carries a current pointer from the pre-coverage writer must keep
// serving it: the coverage migration has to backfill an anchor rather than leave the retained
// batch ungraded.
await withTemporaryDatabase("dexera-d1-coverage-", (database) => {
  const preCoverageMigrations = ledgerMigrations.slice(0, -1);
  const coverageMigration = ledgerMigrations.at(-1);
  assert.equal(coverageMigration, "20260812000300_ingestion_attempt_observations.sql");

  database.executeFile(foundationMigration);
  preCoverageMigrations.forEach((migration) => database.executeFile(migration));
  database.execute(
    acceptedAttempt({
      attemptId: "attempt:pre-coverage:1",
      idempotencyKey: "ingest-universe:2026-08-12T07:59",
      sourceBatchId: "source-batch:licensed-safe:20260812t0759z",
      batchId: "batch:licensed-safe:20260812t0759z",
      digest: "d".repeat(64),
      completedAt: "2026-08-12T08:00:03.000Z",
      normalizedAt: "2026-08-12T08:00:02.000Z",
      withCoverage: false,
    }),
    "recording an accepted attempt before coverage existed",
  );
  database.execute(
    acceptedAttempt({
      attemptId: "attempt:pre-coverage-stale:1",
      idempotencyKey: "ingest-universe:2026-08-12T08:01",
      sourceBatchId: "source-batch:licensed-safe:20260812t0801z",
      batchId: "batch:licensed-safe:20260812t0801z",
      digest: "f".repeat(64),
      completedAt: "2026-08-12T08:01:03.000Z",
      normalizedAt: "2026-08-12T08:01:02.000Z",
      freshness: "stale",
      withCoverage: false,
    }),
    "recording a stale accepted attempt before coverage existed",
  );
  database.execute(
    `
      INSERT INTO ingestion_current_pointers
        (stream_id, schema_version, accepted_attempt_id, updated_at)
      VALUES ('fx:universe', '1.0.0', 'attempt:pre-coverage-stale:1', '2026-08-12T08:01:04.000Z');
    `,
    "advancing the pointer to the stale attempt before coverage existed",
  );

  database.executeFile(coverageMigration);
  database.executeFile(coverageMigration);
  assertIngestionLedgerSchema(database);
  assert.deepEqual(
    database.queryRows(
      `SELECT attempt_id, data_through_at, data_through_basis
       FROM ingestion_attempt_observations ORDER BY attempt_id`,
    ),
    [
      {
        attempt_id: "attempt:pre-coverage:1",
        // The grade was `fresh`, so the earliest observation end it can represent is the
        // normalization instant minus the policy's 120-second fresh window, and it is
        // published as a bound rather than an observation.
        data_through_at: "2026-08-12T07:58:02.000Z",
        data_through_basis: "estimated_lower_bound",
      },
    ],
  );
  database.execute(
    "UPDATE ingestion_current_pointers SET accepted_attempt_id = accepted_attempt_id, updated_at = updated_at WHERE stream_id = 'fx:universe'",
    "treating repeated advancement of an uncovered stale pointer as a no-op",
  );
  database.expectFailure(
    `
      INSERT INTO ingestion_attempts (
        attempt_id, schema_version, stream_id, idempotency_key, attempt_number, outcome,
        validation_status, availability, completeness, freshness, expected_instrument_count,
        accepted_instrument_count, normalized_bar_count, started_at, completed_at,
        normalized_at, source_id, source_batch_id, batch_id, manifest_id, manifest_object_id,
        manifest_schema_version, manifest_layout_version, manifest_key, manifest_content_hash,
        manifest_content_type, manifest_encoding, manifest_byte_length, manifest_revision,
        manifest_created_at
      ) VALUES (
        'attempt:uncovered:1', '1.0.0', 'fx:universe', 'ingest-universe:2026-08-12T08:20', 1,
        'accepted', 'accepted', 'available', 'complete', 'fresh', 28, 28, 28,
        '2026-08-12T08:20:00.000Z', '2026-08-12T08:20:03.000Z', '2026-08-12T08:20:02.000Z',
        'fixture:licensed-safe:synthetic-fx-v1', 'source-batch:licensed-safe:20260812t0820z',
        'batch:licensed-safe:20260812t0820z', 'manifest:sha256:${"e".repeat(64)}',
        'object:sha256:${"e".repeat(64)}', '1.0.0', 'v1',
        'v1/manifests/2026/08/12/${"e".repeat(64)}', 'sha256:${"e".repeat(64)}',
        'application/json', 'identity', 128, 1, '2026-08-12T08:20:03.000Z'
      );
      UPDATE ingestion_current_pointers
      SET accepted_attempt_id = 'attempt:uncovered:1', updated_at = '2026-08-12T08:20:04.000Z'
      WHERE stream_id = 'fx:universe';
    `,
    "advancing the pointer to a graded attempt without observation coverage",
  );
});

console.log(
  `${migrations.length} timestamped D1 migration(s) passed clean, repeated, upgrade, and constraint validation.`,
);
