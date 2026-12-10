// Cloudflare facts shared by the dev runner, deploy script, doctor and tests. Values come from
// the committed Worker configs, Cargo.lock and the API's exported settings manifest
// (contracts/settings.json, generated from apps/api/src/config.rs), so each is written once.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const API_DIRECTORY = resolve(ROOT, "apps/api");
export const WEB_DIRECTORY = resolve(ROOT, "apps/web");
export const WRANGLER = resolve(ROOT, "node_modules/.bin/wrangler");

/**
 * The API's configuration as it exports it: setting names (`variables`, `secrets`), the D1
 * `database_binding` and `market_database_binding`, the R2 `pictures_binding`, the `local`
 * development settings, the secrets' validation rules and the scheduled jobs' `crons`.
 */
export const API_SETTINGS = JSON.parse(
  readFileSync(resolve(ROOT, "contracts/settings.json"), "utf8"),
);
export const DATABASE_BINDING = API_SETTINGS.database_binding;
export const MARKET_DATABASE_BINDING = API_SETTINGS.market_database_binding;
/** Every D1 binding the API declares, each with its own migrations. */
export const DATABASE_BINDINGS = [DATABASE_BINDING, MARKET_DATABASE_BINDING];
export const PICTURES_BINDING = API_SETTINGS.pictures_binding;
/** Each scheduled job's cron by name (`budget::CRONS`): exactly the API's `triggers.crons`. */
export const CRONS = API_SETTINGS.crons;

/** Parses the repository's wrangler.jsonc files, which use whole-line `//` comments only. */
export function readJsonc(source) {
  return JSON.parse(
    source
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .join("\n"),
  );
}

export function workerConfig(directory) {
  return readJsonc(readFileSync(resolve(directory, "wrangler.jsonc"), "utf8"));
}

/** The API's D1 database entry for `binding`: the account database unless named. */
export function apiDatabase(config, binding = DATABASE_BINDING) {
  const database = config.d1_databases?.find((entry) => entry.binding === binding);
  if (!database?.database_name) {
    throw new Error(`apps/api/wrangler.jsonc must bind a D1 database as ${binding}.`);
  }
  return database;
}

/** The API's R2 bucket for profile pictures. */
export function apiPictures(config) {
  const bucket = config.r2_buckets?.find((entry) => entry.binding === PICTURES_BINDING);
  if (!bucket?.bucket_name) {
    throw new Error(`apps/api/wrangler.jsonc must bind an R2 bucket as ${PICTURES_BINDING}.`);
  }
  return bucket;
}

/** The public origin: the web Worker's custom domain. */
export function siteUrl(config) {
  const domain = config.routes?.find((route) => route.custom_domain)?.pattern;
  if (!domain) throw new Error("apps/web/wrangler.jsonc must declare a custom domain route.");
  return `https://${domain}`;
}

/** `worker-build` must match the locked `worker` crate it generates bindings for. */
export function workerBuildVersion(lockfile = readFileSync(resolve(ROOT, "Cargo.lock"), "utf8")) {
  const version = /\[\[package\]\]\nname = "worker"\nversion = "([^"]+)"/.exec(lockfile)?.[1];
  if (!version) throw new Error("Cargo.lock does not lock the worker crate.");
  return version;
}

// `node scripts/cloudflare.mjs install-worker-build` installs the matching worker-build.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== "install-worker-build") {
    throw new Error("Usage: node scripts/cloudflare.mjs install-worker-build");
  }
  const crate = `worker-build@${workerBuildVersion()}`;
  console.log(`$ cargo install --locked ${crate}`);
  const result = spawnSync("cargo", ["install", "--locked", crate], { stdio: "inherit" });
  process.exitCode = result.status ?? 1;
}
