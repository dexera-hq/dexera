// Production deployment to Cloudflare. Run by .github/workflows/deploy.yml after CI passes on main.
// Order: D1 database, migrations, API secrets, API Worker, web Worker, then a live health check.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const DATABASE_NAME = "dexera";
export const API_SECRETS = ["AUTH_SECRET", "RESEND_API_KEY"];

/** Parses the repository's wrangler.jsonc files, which use whole-line `//` comments only. */
export function readJsonc(source) {
  return JSON.parse(
    source
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .join("\n"),
  );
}

/** The API config with the resolved D1 id. Kept out of git: ids are account specific. */
export function apiDeployConfig(config, databaseId) {
  if (!/^[0-9a-f-]{36}$/.test(databaseId)) throw new Error("Invalid D1 database id.");
  const { $schema: _schema, ...rest } = config;
  const databases = rest.d1_databases ?? [];
  if (!databases.some((database) => database.database_name === DATABASE_NAME)) {
    throw new Error(`apps/api/wrangler.jsonc must bind the ${DATABASE_NAME} D1 database.`);
  }
  return {
    ...rest,
    d1_databases: databases.map((database) =>
      database.database_name === DATABASE_NAME
        ? { ...database, database_id: databaseId }
        : database,
    ),
  };
}

/** Validates deployment inputs before anything changes remotely. Returns missing names. */
export function missingEnvironment(env) {
  return ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", ...API_SECRETS].filter(
    (name) => !env[name],
  );
}

export function secretProblems(env) {
  const problems = [];
  if (env.AUTH_SECRET && env.AUTH_SECRET.length < 32) {
    problems.push("AUTH_SECRET must contain at least 32 characters.");
  }
  if (env.RESEND_API_KEY && !env.RESEND_API_KEY.startsWith("re_")) {
    problems.push("RESEND_API_KEY must be a Resend API key (re_...).");
  }
  return problems;
}

function run(command, args, { cwd, input, capture = false } = {}) {
  console.log(`$ ${[command, ...args].join(" ")}`);
  const result = spawnSync(command, args, {
    cwd,
    input,
    encoding: "utf8",
    stdio: [input === undefined ? "inherit" : "pipe", capture ? "pipe" : "inherit", "inherit"],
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

async function main() {
  const root = resolve(import.meta.dirname, "..");
  const api = resolve(root, "apps/api");
  const web = resolve(root, "apps/web");
  const wrangler = resolve(root, "node_modules/.bin/wrangler");

  const missing = missingEnvironment(process.env);
  const problems = secretProblems(process.env);
  if (missing.length || problems.length) {
    for (const name of missing) console.error(`Missing deployment secret: ${name}`);
    for (const problem of problems) console.error(problem);
    throw new Error("Deployment configuration is incomplete; see docs/engineering/deployment.md.");
  }

  const list = () =>
    JSON.parse(run(wrangler, ["d1", "list", "--json"], { cwd: api, capture: true }));
  let database = list().find((entry) => entry.name === DATABASE_NAME);
  if (!database) {
    run(wrangler, ["d1", "create", DATABASE_NAME], { cwd: api });
    database = list().find((entry) => entry.name === DATABASE_NAME);
  }
  if (!database?.uuid) throw new Error(`D1 database ${DATABASE_NAME} could not be resolved.`);

  const config = apiDeployConfig(
    readJsonc(readFileSync(resolve(api, "wrangler.jsonc"), "utf8")),
    database.uuid,
  );
  const deployConfig = resolve(api, ".wrangler-deploy.json");
  writeFileSync(deployConfig, `${JSON.stringify(config, null, 2)}\n`);
  const secrets = mkdtempSync(join(tmpdir(), "dexera-secrets-"));
  try {
    run(wrangler, ["d1", "migrations", "apply", "DB", "--remote", "--config", deployConfig], {
      cwd: api,
    });
    const secretFile = join(secrets, "api.json");
    writeFileSync(
      secretFile,
      JSON.stringify(Object.fromEntries(API_SECRETS.map((name) => [name, process.env[name]]))),
    );
    chmodSync(secretFile, 0o600);
    run(wrangler, ["secret", "bulk", secretFile, "--config", deployConfig], { cwd: api });
    run(wrangler, ["deploy", "--config", deployConfig], { cwd: api });
  } finally {
    rmSync(secrets, { recursive: true, force: true });
    rmSync(deployConfig, { force: true });
  }

  run("pnpm", ["--filter", "@dexera/web", "build:cloudflare"], { cwd: root });
  run("pnpm", ["--filter", "@dexera/web", "deploy:cloudflare"], { cwd: root });

  const site = process.env.DEXERA_SITE_URL ?? "https://usedexera.com";
  await verify(new URL("/api/health", site).href);
  console.log(`Deployed and verified ${site}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
