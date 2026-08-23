import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const workerConfigPath = fileURLToPath(new URL("../apps/api/wrangler.jsonc", import.meta.url));

function runWrangler(args, { allowFailure = false, printOutput = false } = {}) {
  const result = spawnSync("pnpm", ["exec", "wrangler", ...args], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: process.env,
  });

  if (printOutput) {
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
  }

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0 && !allowFailure) {
    throw new Error(result.stderr || result.stdout || `Wrangler exited with ${result.status}`);
  }

  return result;
}

function getJson(args) {
  const result = runWrangler(args);

  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`Wrangler returned invalid JSON for: ${args.join(" ")}`);
  }
}

function ensureD1Database() {
  let databases = getJson(["d1", "list", "--json"]);
  let database = databases.find(({ name }) => name === "dexera-db");

  if (!database) {
    runWrangler(["d1", "create", "dexera-db"], { printOutput: true });
    databases = getJson(["d1", "list", "--json"]);
    database = databases.find(({ name }) => name === "dexera-db");
  }

  if (!database?.uuid) {
    throw new Error("Unable to resolve the dexera-db D1 database ID");
  }

  const config = readFileSync(workerConfigPath, "utf8");
  const updatedConfig = config.replace(/("database_id"\s*:\s*")[^"]+(")/, `$1${database.uuid}$2`);

  if (updatedConfig === config && !config.includes(database.uuid)) {
    throw new Error("Unable to update the D1 database ID in apps/api/wrangler.jsonc");
  }

  if (updatedConfig !== config) {
    writeFileSync(workerConfigPath, updatedConfig);
  }
}

function ensureR2Bucket() {
  const bucket = runWrangler(["r2", "bucket", "info", "dexera-storage", "--json"], {
    allowFailure: true,
  });

  if (bucket.status !== 0) {
    runWrangler(["r2", "bucket", "create", "dexera-storage"], { printOutput: true });
  }
}

function ensureQueue(name) {
  const queue = runWrangler(["queues", "info", name], { allowFailure: true });
  if (queue.status !== 0) {
    runWrangler(["queues", "create", name, "--message-retention-period-secs", "86400"], {
      printOutput: true,
    });
    return;
  }

  runWrangler(["queues", "update", name, "--message-retention-period-secs", "86400"], {
    printOutput: true,
  });
}

function ensurePagesProject() {
  const projects = getJson(["pages", "project", "list", "--json"]);
  const exists = projects.some((project) => project["Project Name"] === "dexera-web");

  if (!exists) {
    runWrangler(["pages", "project", "create", "dexera-web", "--production-branch", "main"], {
      printOutput: true,
    });
  }
}

ensureD1Database();
ensureR2Bucket();
ensureQueue("dexera-email");
ensureQueue("dexera-email-dlq");
ensurePagesProject();

console.log("Cloudflare resources are ready.");
