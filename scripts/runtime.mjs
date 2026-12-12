import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, realpathSync, writeFileSync, writeSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { CRONS } from "./cloudflare.mjs";

export function parsePort(value, name) {
  if (!/^\d+$/.test(String(value)) || Number(value) < 1024 || Number(value) > 65535) {
    throw new Error(`${name} must be an integer between 1024 and 65535.`);
  }
  return Number(value);
}

export function portsFor(root, env = process.env) {
  const hash = createHash("sha256").update(realpathSync(root)).digest().readUInt32BE(0);
  const base = 20000 + (hash % 15000) * 2;
  const api = parsePort(env.DEXERA_API_PORT ?? base, "DEXERA_API_PORT");
  const web = parsePort(env.DEXERA_WEB_PORT ?? base + 1, "DEXERA_WEB_PORT");
  if (api === web) throw new Error("DEXERA_API_PORT and DEXERA_WEB_PORT must differ.");
  // Wrangler would otherwise take the first free port from 9229, which worktrees race for.
  return { api, web, inspector: 10000 + (hash % 9999) };
}

/** The API's per-minute crons: the market ingester's and the alert job's. */
export const MINUTE_CRONS = [CRONS.market_sync, CRONS.alerts];

/**
 * Runs the local API Worker's scheduled event for `cron` (one of `CRONS`) as Cloudflare would,
 * scheduled at `time` (milliseconds) when given and now otherwise. `wrangler dev` runs no cron on
 * its own; it answers this route instead.
 */
export async function runCron(apiPort, cron, { signal, time } = {}) {
  const url = new URL(`http://127.0.0.1:${apiPort}/cdn-cgi/handler/scheduled`);
  url.searchParams.set("cron", cron);
  if (time !== undefined) url.searchParams.set("time", String(time));
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`The ${cron} cron answered ${response.status}.`);
}

/**
 * Runs the per-minute crons at the start of every minute until `signal` aborts, as production
 * does, so markets sync and alerts fire in local development, plus the economic calendar cron
 * every six minutes (and once on startup) so local Intelligence has live macro releases. Failures
 * are reported and the next tick tries again.
 */
export function scheduleMinutes(apiPort, { signal, report }) {
  const fire = (cron) =>
    runCron(apiPort, cron, { signal }).catch((error) => {
      if (!signal.aborted) report(error.message);
    });
  void fire(CRONS.economic_calendar);
  const next = () => {
    if (signal.aborted) return;
    const wait = 60_000 - (Date.now() % 60_000) + 500;
    const timer = setTimeout(async () => {
      const crons = [...MINUTE_CRONS];
      if (new Date().getUTCMinutes() % 6 === 0) crons.push(CRONS.economic_calendar);
      await Promise.all(crons.map(fire));
      next();
    }, wait);
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  };
  next();
}

export async function assertPortAvailable(port) {
  await new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.once("error", (error) =>
      reject(
        new Error(
          `Port ${port} is unavailable; stop its owner or set DEXERA_API_PORT/DEXERA_WEB_PORT.`,
          { cause: error },
        ),
      ),
    );
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => server.close(resolvePromise));
  });
}

/**
 * Runs `onOrphan` once this process's parent has gone. A killed shell or `timeout` signals its
 * direct child only, which would leave browsers and servers running, loading the machine and
 * holding their ports.
 */
export function watchParent(onOrphan) {
  const parent = process.ppid;
  const timer = setInterval(() => {
    if (process.ppid === parent) return;
    clearInterval(timer);
    onOrphan();
  }, 500);
  timer.unref();
}

/**
 * Waits until no other process on this machine holds `port`, then holds it. The system frees it
 * when the process ends, however it ends, so a crash leaves nothing behind.
 */
export async function takeTurn(port, { onWait = () => {}, signal, retryMs = 1000 } = {}) {
  for (let waited = false; ; waited = true) {
    signal?.throwIfAborted();
    const server = createServer((socket) => socket.destroy());
    const error = await new Promise((done) => {
      server.once("error", done);
      server.listen({ host: "127.0.0.1", port, exclusive: true }, () => done(undefined));
    });
    if (!error) {
      server.unref();
      return () => new Promise((done) => server.close(done));
    }
    if (error.code !== "EADDRINUSE") throw error;
    if (!waited) onWait();
    await delay(retryMs, undefined, { signal });
  }
}

export function artifactDirectory(root, kind, override) {
  const directory = override
    ? resolve(root, override)
    : resolve(
        root,
        ".artifacts",
        `${kind}-${new Date().toISOString().replaceAll(":", "-")}-${process.pid}`,
      );
  mkdirSync(directory, { recursive: true });
  return directory;
}

export function writeMetadata(directory, metadata) {
  writeFileSync(resolve(directory, "run.json"), `${JSON.stringify(metadata, null, 2)}\n`);
}

/**
 * Starts a service in its own process group, appending its output to `<name>.log`. With
 * `onLine`, output also goes through the runner line by line, after it reaches the log.
 */
export function startService(name, command, args, { root, directory, env, cwd = root, onLine }) {
  if (process.platform === "win32")
    throw new Error("Local process management requires macOS or Linux.");
  const log = resolve(directory, `${name}.log`);
  const descriptor = openSync(log, "a");
  let child;
  try {
    const output = onLine ? "pipe" : descriptor;
    child = spawn(command, args, {
      cwd,
      env,
      detached: true,
      stdio: ["ignore", output, output],
    });
  } catch (error) {
    closeSync(descriptor);
    throw error;
  }
  if (onLine) {
    forwardLines(child.stdout, descriptor, onLine);
    forwardLines(child.stderr, descriptor, onLine);
    child.once("close", () => closeSync(descriptor));
  } else {
    closeSync(descriptor);
  }
  const service = { name, child, log, command: [command, ...args], exited: false, failure: null };
  service.done = new Promise((done) => {
    child.once("error", (error) => {
      service.failure = error;
      service.exited = true;
      done();
    });
    child.once("exit", (code, signal) => {
      service.exited = true;
      service.failure ??= new Error(`${name} exited (${signal ?? code}); see ${log}`);
      done();
    });
  });
  return service;
}

function forwardLines(stream, descriptor, onLine) {
  let partial = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    writeSync(descriptor, chunk);
    const lines = (partial + chunk).split(/\r?\n/);
    partial = lines.pop();
    for (const line of lines) onLine(line);
  });
  stream.once("end", () => {
    if (partial) onLine(partial);
  });
}

/** Runs a setup command to completion, appending its output to `<name>.log`. */
export async function runStep(name, command, args, { signal, ...options }) {
  const step = startService(name, command, args, options);
  const onAbort = () => signalGroup(step, "SIGTERM");
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    await step.done;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  if (step.child.exitCode !== 0) throw step.failure;
}

function signalGroup(service, signal) {
  if (!service.child.pid) return;
  try {
    process.kill(-service.child.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

export async function stopServices(services) {
  for (const service of services) signalGroup(service, "SIGTERM");
  await Promise.race([
    Promise.all(services.map((service) => service.done)),
    delay(2000, undefined, { ref: false }),
  ]);
  // Kill surviving descendants even when their direct parent already exited.
  for (const service of services) signalGroup(service, "SIGKILL");
  await Promise.all(services.map((service) => service.done));
}

export async function waitForHttp(url, services, { timeout = 180000, signal, validate } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    const failed = services.find((service) => service.exited);
    if (failed) throw failed.failure;
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([AbortSignal.timeout(1000), ...(signal ? [signal] : [])]),
      });
      if (response.ok && (!validate || (await validate(response)))) return;
      await response.body?.cancel();
    } catch (error) {
      if (signal?.aborted) throw error;
    }
    await delay(150, undefined, { signal });
  }
  throw new Error(`Timed out after ${timeout}ms waiting for ${url}; inspect service logs.`);
}
