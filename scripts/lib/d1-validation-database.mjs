import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";

const WRANGLER_ARGS = ["--filter", "@dexera/worker", "exec", "wrangler", "d1"];

function printFailure(result) {
  if (result.stdout) {
    process.stderr.write(result.stdout);
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }
}

export class D1ValidationDatabase {
  constructor({ root, migrationDirectory, persistence }) {
    this.root = root;
    this.migrationDirectory = migrationDirectory;
    this.persistence = persistence;
  }

  localDatabaseArgs() {
    return [
      "DB",
      "--local",
      "--persist-to",
      this.persistence,
      "--config",
      path.join(this.root, "wrangler/wrangler.jsonc"),
    ];
  }

  runWrangler(args, options = {}) {
    return spawnSync("pnpm", [...WRANGLER_ARGS, ...args], {
      encoding: "utf8",
      ...options,
    });
  }

  applyMigrations() {
    const result = this.runWrangler(["migrations", "apply", ...this.localDatabaseArgs()], {
      stdio: "inherit",
    });
    if (result.status !== 0) {
      throw new Error("Wrangler could not discover and apply the timestamped D1 migrations");
    }
  }

  executeFile(migration, stdio = "pipe") {
    const result = this.runWrangler(
      [
        "execute",
        ...this.localDatabaseArgs(),
        "--file",
        path.join(this.migrationDirectory, migration),
      ],
      { stdio },
    );
    if (result.status !== 0) {
      printFailure(result);
      throw new Error(`D1 migration ${migration} failed during direct application`);
    }
  }

  execute(sql, description) {
    const result = this.runWrangler([
      "execute",
      ...this.localDatabaseArgs(),
      "--command",
      sql,
      "--json",
    ]);
    if (result.status !== 0) {
      printFailure(result);
      throw new Error(`D1 validation failed: ${description}`);
    }
    return JSON.parse(result.stdout);
  }

  expectFailure(sql, description) {
    const result = this.runWrangler([
      "execute",
      ...this.localDatabaseArgs(),
      "--command",
      sql,
      "--json",
    ]);
    if (result.status === 0) {
      throw new Error(`D1 unexpectedly allowed ${description}`);
    }
  }

  queryRows(sql) {
    const response = this.execute(sql, "querying validation state");
    assert.equal(response.length, 1);
    assert.equal(response[0].success, true);
    return response[0].results;
  }
}
