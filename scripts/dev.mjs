import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  artifactDirectory,
  assertPortAvailable,
  portsFor,
  runStep,
  startService,
  stopServices,
  waitForHttp,
  writeMetadata,
} from "./runtime.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const production = process.argv.includes("--production");
if (process.argv.slice(2).some((arg) => arg !== "--production"))
  throw new Error("Usage: node scripts/dev.mjs [--production]");
const ports = portsFor(root);
const directory = artifactDirectory(
  root,
  production ? "production" : "dev",
  process.env.DEXERA_ARTIFACT_DIR,
);
const abort = new AbortController();
const services = [];
const metadata = {
  startedAt: new Date().toISOString(),
  root,
  mode: production ? "production" : "development",
  ports,
  services: [],
};
const env = {
  ...process.env,
  WRANGLER_SEND_METRICS: "false",
  DEXERA_API_ORIGIN: `http://127.0.0.1:${ports.api}`,
};
const wrangler = resolve(root, "node_modules/.bin/wrangler");
// Wrangler runs the Worker's custom build in its working directory, so start from the crate.
const apiDirectory = resolve(root, "apps/api");
const apiConfig = resolve(apiDirectory, "wrangler.jsonc");
// Development keeps its local D1 between runs; each production smoke run starts empty.
const d1State = production
  ? resolve(directory, "d1")
  : resolve(root, "apps/api", ".wrangler/state");
// Local variables: codes are written to api.log instead of being emailed. A developer can
// override them, for example to send through Resend, in the ignored apps/api/.dev.vars.
const apiVariables = resolve(directory, "api.env");
writeFileSync(
  apiVariables,
  [
    "DEXERA_ENVIRONMENT=local",
    "EMAIL_DELIVERY=log",
    `AUTH_SECRET=${randomBytes(32).toString("hex")}`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);
const developerVariables = resolve(apiDirectory, ".dev.vars");
let receivedSignal;
const onSignal = (signal) => {
  receivedSignal = signal;
  abort.abort();
};
const onInterrupt = () => onSignal("SIGINT");
const onTerminate = () => onSignal("SIGTERM");
process.once("SIGINT", onInterrupt);
process.once("SIGTERM", onTerminate);

try {
  await Promise.all([assertPortAvailable(ports.api), assertPortAvailable(ports.web)]);
  await runStep(
    "migrations",
    wrangler,
    ["d1", "migrations", "apply", "DB", "--local", "--config", apiConfig, "--persist-to", d1State],
    { root, directory, env, signal: abort.signal },
  );
  services.push(
    startService(
      "api",
      wrangler,
      [
        "dev",
        "--config",
        apiConfig,
        "--ip",
        "127.0.0.1",
        "--port",
        String(ports.api),
        "--persist-to",
        d1State,
        "--env-file",
        apiVariables,
        ...(existsSync(developerVariables) ? ["--env-file", developerVariables] : []),
        "--show-interactive-dev-session=false",
      ],
      { root, directory, env, cwd: apiDirectory },
    ),
  );
  services.push(
    startService(
      "web",
      "pnpm",
      [
        "--filter",
        "@dexera/web",
        production ? "start" : "dev",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(ports.web),
      ],
      { root, directory, env },
    ),
  );
  metadata.services = services.map(({ name, child, log, command }) => ({
    name,
    pid: child.pid,
    log,
    command,
  }));
  writeMetadata(directory, metadata);
  console.log(
    `Dexera ${metadata.mode}: http://127.0.0.1:${ports.web}\nAPI: http://127.0.0.1:${ports.api}\nLogs: ${directory}`,
  );
  await Promise.all([
    // The first run compiles the Rust Worker to WebAssembly, which can take several minutes.
    waitForHttp(`http://127.0.0.1:${ports.api}/readyz`, services, {
      signal: abort.signal,
      timeout: 600000,
    }),
    waitForHttp(`http://127.0.0.1:${ports.web}`, services, { signal: abort.signal }),
  ]);
  metadata.readyAt = new Date().toISOString();
  writeMetadata(directory, metadata);
  console.log("Dexera services are ready.");
  await Promise.race([
    ...services.map((service) =>
      service.done.then(() => {
        throw service.failure;
      }),
    ),
    new Promise((done) => abort.signal.addEventListener("abort", done, { once: true })),
  ]);
} catch (error) {
  if (!receivedSignal) {
    metadata.error = error.message;
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  abort.abort();
  await stopServices(services);
  metadata.stoppedAt = new Date().toISOString();
  metadata.signal = receivedSignal;
  writeMetadata(directory, metadata);
  process.removeListener("SIGINT", onInterrupt);
  process.removeListener("SIGTERM", onTerminate);
}
