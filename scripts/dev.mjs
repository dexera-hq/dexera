import { fileURLToPath } from "node:url";
import {
  artifactDirectory,
  assertPortAvailable,
  portsFor,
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
  DEXERA_API_HOST: "127.0.0.1",
  DEXERA_API_PORT: String(ports.api),
  DEXERA_API_ORIGIN: `http://127.0.0.1:${ports.api}`,
};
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
  services.push(
    startService("api", "cargo", ["run", "--locked", "-p", "dexera-api", "--bin", "dexera-api"], {
      root,
      directory,
      env,
    }),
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
    waitForHttp(`http://127.0.0.1:${ports.api}/readyz`, services, { signal: abort.signal }),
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
