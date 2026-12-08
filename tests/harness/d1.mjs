import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getPlatformProxy } from "wrangler";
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

/**
 * A local D1 for each of `bindings`, with its migrations applied, in a throwaway Worker named
 * `name`. `env` holds the databases by binding; `dispose` closes them and removes the Worker.
 */
export async function localD1(name, bindings) {
  const directory = mkdtempSync(join(tmpdir(), `dexera-${name}-`));
  const configPath = join(directory, "wrangler.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      name,
      compatibility_date: workerConfig(API_DIRECTORY).compatibility_date,
      d1_databases: bindings.map((binding) => ({
        binding,
        database_name: binding,
        database_id: binding,
      })),
    }),
  );
  const proxy = await getPlatformProxy({ configPath, persist: false });
  for (const binding of bindings) await migrate(proxy.env[binding], binding);
  return {
    env: proxy.env,
    async dispose() {
      await proxy.dispose();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
