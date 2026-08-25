import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stateDirectory = path.join(root, ".wrangler", "e2e");
const apiEnvironment = path.join(stateDirectory, "api.env");
const maximumServerPort = 65_535 - 1_000;
const apiPort = port("E2E_API_PORT", 8788, maximumServerPort);
const webPort = port("E2E_WEB_PORT", 4173, maximumServerPort);

function port(name, fallback, maximum = 65_535) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${name} must be an integer between 1 and ${maximum}`);
  }
  return value;
}

async function run(command, args, options = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, ...options.env },
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) reject(new Error(`${command} exited after signal ${signal}`));
      else if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

if (stateDirectory !== path.join(root, ".wrangler", "e2e")) {
  throw new Error("Refusing to reset an unexpected E2E state directory");
}

await rm(stateDirectory, { force: true, recursive: true });
await mkdir(stateDirectory, { recursive: true });
await writeFile(
  apiEnvironment,
  [
    "BETTER_AUTH_SECRET=e2e-secret-that-is-at-least-thirty-two-characters",
    "BOOTSTRAP_ADMIN_EMAILS=",
    "GOOGLE_CLIENT_ID=e2e.apps.googleusercontent.com",
    "GOOGLE_CLIENT_SECRET=e2e-google-client-secret",
    "RESEND_API_KEY=re_e2e_key",
    "TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA",
    "",
  ].join("\n"),
  { mode: 0o600 },
);
await run(
  "pnpm",
  [
    "--filter",
    "@dexera/api",
    "exec",
    "wrangler",
    "d1",
    "migrations",
    "apply",
    "DB",
    "--local",
    "--persist-to",
    stateDirectory,
  ],
  { env: { CI: "true" } },
);
await run("pnpm", [
  "exec",
  "turbo",
  "run",
  "i18n:compile",
  "--filter=@dexera/api",
  "--framework-inference=false",
]);
await run(
  "pnpm",
  ["exec", "turbo", "run", "build:direct", "--filter=@dexera/web", "--framework-inference=false"],
  {
    env: {
      VITE_API_URL: `http://127.0.0.1:${apiPort}`,
      VITE_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
    },
  },
);
await run("pnpm", ["exec", "playwright", "test", ...process.argv.slice(2)], {
  env: {
    E2E_API_PORT: String(apiPort),
    E2E_WEB_PORT: String(webPort),
  },
});
