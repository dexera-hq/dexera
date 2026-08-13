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

console.log(
  `${migrations.length} timestamped D1 migration(s) passed clean, repeated, upgrade, and constraint validation.`,
);
