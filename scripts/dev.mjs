import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { styleText } from "node:util";
import {
  API_DIRECTORY,
  API_SETTINGS,
  DATABASE_BINDINGS,
  ROOT as root,
  workerConfig,
  WRANGLER as wrangler,
} from "./cloudflare.mjs";
import { createLogFormatter } from "./log-format.mjs";
import { startMonitor } from "./monitor.mjs";
import {
  artifactDirectory,
  assertPortAvailable,
  portsFor,
  runStep,
  scheduleMinutes,
  startService,
  stopServices,
  waitForHttp,
  watchParent,
  writeMetadata,
} from "./runtime.mjs";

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
let monitor;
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
  // Every worktree names its Worker the same, so each keeps its own registry of running Workers
  // rather than the one in the home directory.
  WRANGLER_REGISTRY_PATH: resolve(directory, "registry"),
  DEXERA_API_ORIGIN: `http://127.0.0.1:${ports.api}`,
};
// Wrangler runs the Worker's custom build in its working directory, so start from the crate.
// DEXERA_API_PREBUILT=1 serves the Worker that `pnpm build` left in apps/api/build: CI has just
// built it, and the custom build would optimize the same wasm again in every shard.
const prebuilt = production && process.env.DEXERA_API_PREBUILT === "1";
if (prebuilt && !existsSync(resolve(API_DIRECTORY, "build/index.js")))
  throw new Error("DEXERA_API_PREBUILT is set but apps/api/build is missing. Run pnpm build.");
const apiConfig = resolve(API_DIRECTORY, prebuilt ? ".wrangler-prebuilt.json" : "wrangler.jsonc");
if (prebuilt) {
  const { $schema: _schema, build: _build, ...config } = workerConfig(API_DIRECTORY);
  writeFileSync(apiConfig, `${JSON.stringify(config, null, 2)}\n`);
}
// Development keeps its local D1 between runs; each production smoke run starts empty.
const d1State = production ? resolve(directory, "d1") : resolve(API_DIRECTORY, ".wrangler/state");
// The API's local settings (`LOCAL_SETTINGS` in apps/api/src/config.rs): codes are written to
// api.log instead of being emailed, market data comes from Hyperliquid's public API, the
// assistant and the portfolio from the mock providers, and simulated people chat in simulated
// public rooms. News comes from investingLive's feed, positioning from the CFTC's public
// reporting API and the ECB's and BoJ's meetings from their sites. DEXERA_MARKET_DATA=mock,
// DEXERA_NEWS=mock, DEXERA_POSITIONING=mock and DEXERA_MEETINGS=mock use the
// deterministic offline mocks instead, as the browser tests do. A developer can override
// any setting, for example to send through Resend, in the ignored apps/api/.dev.vars.
const apiSettings = {
  ...API_SETTINGS.local,
  SITE_ORIGIN: `http://127.0.0.1:${ports.web}`,
  ...(process.env.DEXERA_MARKET_DATA ? { MARKET_DATA: process.env.DEXERA_MARKET_DATA } : {}),
  ...(process.env.DEXERA_NEWS ? { NEWS: process.env.DEXERA_NEWS } : {}),
  ...(process.env.DEXERA_POSITIONING ? { POSITIONING: process.env.DEXERA_POSITIONING } : {}),
  ...(process.env.DEXERA_MEETINGS ? { MEETINGS: process.env.DEXERA_MEETINGS } : {}),
  ...(process.env.DEXERA_ECONOMIC_CALENDAR
    ? { ECONOMIC_CALENDAR: process.env.DEXERA_ECONOMIC_CALENDAR }
    : {}),
};
const apiVariables = resolve(directory, "api.env");
writeFileSync(
  apiVariables,
  [
    ...Object.entries(apiSettings).map(([name, value]) => `${name}=${value}`),
    `AUTH_SECRET=${randomBytes(API_SETTINGS.auth_secret_min_bytes).toString("hex")}`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);
const developerVariables = resolve(API_DIRECTORY, ".dev.vars");
// Service output streams to this terminal in readable form; the raw lines stay in the logs.
// styleText drops colors when stdout is not a terminal or NO_COLOR is set.
const style = (format, text) => styleText(format, text, { stream: process.stdout });
const formatLine = createLogFormatter({ style });
const echo = (name) => (raw) => {
  // Shutdown output (pnpm reporting the signal, for example) is only noise; it stays logged.
  if (abort.signal.aborted) return;
  const line = formatLine(name, raw);
  if (line !== undefined) console.log(line);
};
// Ctrl+C under `pnpm dev` makes pnpm exit at once, which closes the terminal session and sends
// this runner SIGHUP; every signal therefore stops the services, and a closed terminal's write
// errors must not end the runner before they are stopped.
let receivedSignal;
const onSignal = (signal) => {
  receivedSignal ??= signal;
  abort.abort();
};
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
for (const signal of SIGNALS) process.on(signal, onSignal);
if (production) watchParent(() => onSignal("SIGTERM"));
for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});

try {
  await Promise.all([
    assertPortAvailable(ports.api),
    assertPortAvailable(ports.web),
    assertPortAvailable(ports.inspector),
  ]);
  const label = (text) => style("dim", text.padEnd(6));
  console.log(
    [
      "",
      `${style("bold", "Dexera")} ${style("dim", metadata.mode)}`,
      `  ${label("Web")}${style("cyan", `http://127.0.0.1:${ports.web}`)}`,
      `  ${label("API")}http://127.0.0.1:${ports.api}`,
      `  ${label("Logs")}${relative(process.cwd(), directory) || "."}`,
      "",
    ].join("\n"),
  );
  for (const binding of DATABASE_BINDINGS) {
    await runStep(
      binding === DATABASE_BINDINGS[0] ? "migrations" : `migrations-${binding.toLowerCase()}`,
      wrangler,
      [
        "d1",
        "migrations",
        "apply",
        binding,
        "--local",
        "--config",
        apiConfig,
        "--persist-to",
        d1State,
      ],
      { root, directory, env, signal: abort.signal },
    );
  }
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
        "--inspector-port",
        String(ports.inspector),
        "--persist-to",
        d1State,
        "--env-file",
        apiVariables,
        ...(existsSync(developerVariables) ? ["--env-file", developerVariables] : []),
        "--show-interactive-dev-session=false",
      ],
      { root, directory, env, cwd: API_DIRECTORY, onLine: echo("api") },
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
        // Node closes a connection that idles for six seconds, and a test client that reuses one
        // at that moment gets a reset. No test leaves one idle for this long.
        ...(production ? ["--keepAliveTimeout", "600000"] : []),
      ],
      { root, directory, env, onLine: echo("web") },
    ),
  );
  metadata.services = services.map(({ name, child, log, command }) => ({
    name,
    pid: child.pid,
    log,
    command,
  }));
  writeMetadata(directory, metadata);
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
  const seconds = ((Date.parse(metadata.readyAt) - Date.parse(metadata.startedAt)) / 1000).toFixed(
    1,
  );
  console.log(
    `\n${style(["bold", "green"], "Ready")} in ${seconds}s ${style("dim", "·")} ${style("cyan", `http://127.0.0.1:${ports.web}`)}\n`,
  );
  // `wrangler dev` runs no cron on its own, so the runner runs the per-minute ones: the alert job,
  // and the ingester, which copies Hyperliquid's market data into the local D1 where it is used.
  // DEXERA_SCHEDULE=0 leaves it to `/cdn-cgi/handler/scheduled` on the API's port.
  if (process.env.DEXERA_SCHEDULE !== "0") {
    scheduleMinutes(ports.api, {
      signal: abort.signal,
      report: (message) => console.error(style("yellow", `schedule: ${message}`)),
    });
  }
  if (production) {
    monitor = startMonitor({
      directory,
      // Liveness alone, the same with D1, and the web server without the API.
      probes: {
        api: `http://127.0.0.1:${ports.api}/healthz`,
        d1: `http://127.0.0.1:${ports.api}/readyz`,
        web: `http://127.0.0.1:${ports.web}/login`,
      },
      groups: () => services.map((service) => service.child.pid),
      // Playwright shows its web server's errors beside the tests they disturb.
      report: (line) => console.error(`stall: ${line}`),
    });
  }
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
    console.error(style("red", error.message));
    process.exitCode = 1;
  }
} finally {
  abort.abort();
  await monitor?.stop();
  await stopServices(services);
  metadata.stoppedAt = new Date().toISOString();
  metadata.signal = receivedSignal;
  writeMetadata(directory, metadata);
  for (const signal of SIGNALS) process.removeListener(signal, onSignal);
}
