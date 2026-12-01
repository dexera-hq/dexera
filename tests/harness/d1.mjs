import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { API_DIRECTORY, workerConfig } from "../../scripts/cloudflare.mjs";

/** Each statement of a migration; a trigger's body holds semicolons of its own. */
function statements(script) {
  return script
    .replace(/--.*$/gm, "")
    .split(/;\s*\n(?!\s*END)/)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

/** Applies a binding's migrations to a local D1. */
export async function migrate(database, name) {
  const { migrations_dir } = workerConfig(API_DIRECTORY).d1_databases.find(
    ({ binding }) => binding === name,
  );
  const path = resolve(API_DIRECTORY, migrations_dir);
  for (const file of readdirSync(path).sort()) {
    for (const statement of statements(readFileSync(join(path, file), "utf8"))) {
      await database.prepare(statement).run();
    }
  }
}
