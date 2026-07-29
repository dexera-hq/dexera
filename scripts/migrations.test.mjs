import assert from "node:assert/strict";
import test from "node:test";
import { orderMigrationFiles } from "./lib/migrations.mjs";

test("orders every timestamp-named D1 migration chronologically", () => {
  assert.deepEqual(
    orderMigrationFiles([
      "README.md",
      "20260729140500_add_snapshot.sql",
      "20260729000000_foundation.sql",
      "20260729113000_add_source.sql",
    ]),
    [
      "20260729000000_foundation.sql",
      "20260729113000_add_source.sql",
      "20260729140500_add_snapshot.sql",
    ],
  );
});

test("rejects sequence numbers, invalid UTC timestamps, and duplicate timestamps", () => {
  assert.throws(
    () => orderMigrationFiles(["0001_foundation.sql"]),
    /must use the UTC timestamp format/,
  );
  assert.throws(
    () => orderMigrationFiles(["20260230000000_invalid_date.sql"]),
    /valid UTC timestamp/,
  );
  assert.throws(
    () => orderMigrationFiles(["20260729000000_foundation.sql", "20260729000000_duplicate.sql"]),
    /timestamp 20260729000000 is duplicated/,
  );
});
