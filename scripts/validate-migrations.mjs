import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { orderMigrationFiles } from "./lib/migrations.mjs";

const root = path.resolve(import.meta.dirname, "..");
const migrationDirectory = path.join(root, "migrations/d1");
const migrations = orderMigrationFiles(await readdir(migrationDirectory));
const persistence = await mkdtemp(path.join(tmpdir(), "dexera-d1-validation-"));
const wranglerArgs = ["--filter", "@dexera/worker", "exec", "wrangler", "d1"];
const localDatabaseArgs = [
  "DB",
  "--local",
  "--persist-to",
  persistence,
  "--config",
  path.join(root, "wrangler/wrangler.jsonc"),
];

try {
  const application = spawnSync(
    "pnpm",
    [...wranglerArgs, "migrations", "apply", ...localDatabaseArgs],
    { stdio: "inherit" },
  );
  if (application.status !== 0) {
    throw new Error("Wrangler could not discover and apply the timestamped D1 migrations");
  }

  for (const migration of migrations) {
    const replay = spawnSync(
      "pnpm",
      [
        ...wranglerArgs,
        "execute",
        ...localDatabaseArgs,
        "--file",
        path.join(migrationDirectory, migration),
      ],
      { stdio: "inherit" },
    );
    if (replay.status !== 0) {
      throw new Error(`D1 migration ${migration} failed during repeatability validation`);
    }
  }
  console.log(`${migrations.length} timestamped D1 migration(s) apply cleanly and repeatably.`);
} finally {
  await rm(persistence, { recursive: true, force: true });
}
