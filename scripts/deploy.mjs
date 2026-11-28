// Production deployment to Cloudflare. Run by .github/workflows/deploy.yml after CI passes on main.
// Order: D1 databases, R2 bucket, migrations, API secrets, API Worker, web Worker, then a live
// health check.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  API_DIRECTORY,
  API_SETTINGS,
  apiDatabase,
  apiPictures,
  DATABASE_BINDINGS,
  ROOT,
  siteUrl,
  WEB_DIRECTORY,
  WRANGLER,
  workerConfig,
} from "./cloudflare.mjs";

/** Worker secrets the API reads. */
export const API_SECRETS = API_SETTINGS.secrets;
const CLOUDFLARE_CREDENTIALS = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"];

/**
 * The API config with each D1 database's resolved id, given by binding. Kept out of git: ids
 * are account specific. Every declared database needs one.
 */
export function apiDeployConfig(config, databaseIds) {
  const { $schema: _schema, ...rest } = config;
  for (const binding of Object.keys(databaseIds)) apiDatabase(config, binding);
  return {
    ...rest,
    d1_databases: (rest.d1_databases ?? []).map((database) => {
      const id = databaseIds[database.binding];
      if (!/^[0-9a-f-]{36}$/.test(id ?? "")) {
        throw new Error(`Invalid D1 database id for ${database.binding}.`);
      }
      return { ...database, database_id: id };
    }),
  };
}

/** Validates deployment inputs before anything changes remotely. Returns missing names. */
export function missingEnvironment(env) {
  return [...CLOUDFLARE_CREDENTIALS, ...API_SECRETS].filter((name) => !env[name]);
}

/**
 * The API's own checks on its secrets, with the limits it exports, so a bad secret fails
 * before anything is deployed rather than when the Worker starts.
 */
export function secretProblems(env) {
  const { auth_secret_min_bytes: minBytes, resend_api_key_prefix: prefix } = API_SETTINGS;
  const problems = [];
  if (env.AUTH_SECRET && Buffer.byteLength(env.AUTH_SECRET) < minBytes) {
    problems.push(`AUTH_SECRET must contain at least ${minBytes} bytes.`);
  }
  if (env.RESEND_API_KEY && !env.RESEND_API_KEY.startsWith(prefix)) {
    problems.push(`RESEND_API_KEY must start with ${prefix}.`);
  }
  return problems;
}

function run(command, args, { cwd, capture = false } = {}) {
  console.log(`$ ${[command, ...args].join(" ")}`);
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["inherit", capture ? "pipe" : "inherit", "inherit"],
  });
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed (${result.status}).`);
  return result.stdout;
}

async function verify(url) {
  const deadline = Date.now() + 180_000;
  let last = "no response";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      const body = await response.text();
      if (response.ok && JSON.parse(body).status === "ok") return;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error.message;
    }
    await delay(5_000);
  }
  throw new Error(`Post-deployment check failed for ${url}: ${last}`);
}

/** Finds the D1 database by name, creating it on the first deployment. */
function resolveDatabase(name) {
  const find = () =>
    JSON.parse(run(WRANGLER, ["d1", "list", "--json"], { cwd: API_DIRECTORY, capture: true })).find(
      (entry) => entry.name === name,
    );
  let database = find();
  if (!database) {
    run(WRANGLER, ["d1", "create", name], { cwd: API_DIRECTORY });
    database = find();
  }
  if (!database?.uuid) throw new Error(`D1 database ${name} could not be resolved.`);
  return database.uuid;
}

/** Creates the R2 bucket on the first deployment; an existing bucket is left as it is. */
function ensureBucket(name) {
  const found = spawnSync(WRANGLER, ["r2", "bucket", "info", name, "--json"], {
    cwd: API_DIRECTORY,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (found.status === 0) return;
  run(WRANGLER, ["r2", "bucket", "create", name], { cwd: API_DIRECTORY });
}

async function main() {
  const missing = missingEnvironment(process.env);
  const problems = secretProblems(process.env);
  if (missing.length || problems.length) {
    for (const name of missing) console.error(`Missing deployment secret: ${name}`);
    for (const problem of problems) console.error(problem);
    throw new Error("Deployment configuration is incomplete; see docs/engineering/deployment.md.");
  }

  const api = workerConfig(API_DIRECTORY);
  const config = apiDeployConfig(
    api,
    Object.fromEntries(
      DATABASE_BINDINGS.map((binding) => [
        binding,
        resolveDatabase(apiDatabase(api, binding).database_name),
      ]),
    ),
  );
  ensureBucket(apiPictures(api).bucket_name);
  const deployConfig = resolve(API_DIRECTORY, ".wrangler-deploy.json");
  writeFileSync(deployConfig, `${JSON.stringify(config, null, 2)}\n`);
  const secrets = mkdtempSync(join(tmpdir(), "dexera-secrets-"));
  try {
    const wrangler = (...args) =>
      run(WRANGLER, [...args, "--config", deployConfig], { cwd: API_DIRECTORY });
    for (const binding of DATABASE_BINDINGS) {
      wrangler("d1", "migrations", "apply", binding, "--remote");
    }
    const secretFile = join(secrets, "api.json");
    writeFileSync(
      secretFile,
      JSON.stringify(Object.fromEntries(API_SECRETS.map((name) => [name, process.env[name]]))),
    );
    chmodSync(secretFile, 0o600);
    wrangler("secret", "bulk", secretFile);
    wrangler("deploy");
  } finally {
    rmSync(secrets, { recursive: true, force: true });
    rmSync(deployConfig, { force: true });
  }

  run("pnpm", ["--filter", "@dexera/web", "build:cloudflare"], { cwd: ROOT });
  run("pnpm", ["--filter", "@dexera/web", "deploy:cloudflare"], { cwd: ROOT });

  const site = process.env.DEXERA_SITE_URL ?? siteUrl(workerConfig(WEB_DIRECTORY));
  await verify(new URL("/api/health", site).href);
  console.log(`Deployed and verified ${site}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
