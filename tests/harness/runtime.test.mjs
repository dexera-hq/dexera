import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  assertPortAvailable,
  parsePort,
  portsFor,
  startService,
  stopServices,
  takeTurn,
  waitForHttp,
} from "../../scripts/runtime.mjs";

async function reservePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { server, port: server.address().port };
}

test("ports remain stable through a checkout symlink and accept explicit overrides", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "dexera-ports-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const alias = join(directory, "alias");
  await symlink(process.cwd(), alias);
  assert.deepEqual(portsFor(alias, {}), portsFor(process.cwd(), {}));
  const { api, web, inspector } = portsFor(alias, {
    DEXERA_API_PORT: "42000",
    DEXERA_WEB_PORT: "42001",
  });
  assert.deepEqual({ api, web }, { api: 42000, web: 42001 });
  // Below every default web and API port, so one worktree's never takes another's.
  assert.ok(inspector >= 10000 && inspector < 20000);
  assert.throws(
    () => portsFor(alias, { DEXERA_API_PORT: "42000", DEXERA_WEB_PORT: "42000" }),
    /must differ/,
  );
  for (const value of ["0", "1023", "65536", "12x", "1.2", "", "-1"]) {
    assert.throws(() => parsePort(value, "PORT"), /between 1024 and 65535/);
  }
});

test("occupied ports fail without replacing the process that owns them", async (context) => {
  const { server, port } = await reservePort();
  context.after(() => new Promise((done) => server.close(done)));
  await assert.rejects(assertPortAvailable(port), /is unavailable/);
  assert.equal(server.listening, true);
});

test("a turn waits for its holder, and ends with the holder's process", async () => {
  const { server, port } = await reservePort();
  await new Promise((done) => server.close(done));
  const holder = spawn(process.execPath, [
    "-e",
    `require("net").createServer().listen(${port}, "127.0.0.1", () => console.log("held"))`,
  ]);
  await once(holder.stdout, "data");
  let waits = 0;
  const turn = takeTurn(port, { retryMs: 20, onWait: () => (waits += 1) });
  const before = await Promise.race([
    turn,
    new Promise((done) => setTimeout(done, 100, "waiting")),
  ]);
  assert.equal(before, "waiting");
  holder.kill("SIGKILL");
  await (await turn)();
  assert.equal(waits, 1);
});

test("startup fails promptly when a service exits", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "dexera-exit-"));
  const service = startService("failing", process.execPath, ["-e", "process.exit(7)"], {
    root: directory,
    directory,
    env: process.env,
  });
  context.after(async () => {
    await stopServices([service]);
    await rm(directory, { recursive: true, force: true });
  });
  const started = Date.now();
  await assert.rejects(
    waitForHttp("http://127.0.0.1:1", [service], { timeout: 5000 }),
    /failing exited \(7\)/,
  );
  assert.ok(
    Date.now() - started < 3000,
    "Do not wait for the startup deadline after a child fails.",
  );
});

test("cleanup stops the service and its descendant listener", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "dexera-cleanup-"));
  const { server, port } = await reservePort();
  await new Promise((done) => server.close(done));
  const grandchild = `require('node:http').createServer((_, response) => response.end('ok')).listen(${port}, '127.0.0.1'); process.on('SIGTERM', () => {});`;
  const parent = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], {stdio: 'inherit'}); setInterval(() => {}, 1000);`;
  const service = startService("parent", process.execPath, ["-e", parent], {
    root: directory,
    directory,
    env: process.env,
  });
  context.after(async () => {
    await stopServices([service]);
    await rm(directory, { recursive: true, force: true });
  });
  await waitForHttp(`http://127.0.0.1:${port}`, [service], { timeout: 5000 });
  await stopServices([service]);
  // A process group signal is asynchronous; wait for the socket to be released.
  for (let attempt = 0; ; attempt++) {
    try {
      await assertPortAvailable(port);
      break;
    } catch (error) {
      if (attempt === 20) throw error;
      await delay(25);
    }
  }
  assert.equal(service.exited, true);
});

test("forwarded output reaches the log first, line by line", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "dexera-lines-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const lines = [];
  const script =
    "process.stdout.write('one\\ntw'); setTimeout(() => { process.stdout.write('o\\n'); process.stderr.write('three'); }, 20);";
  const service = startService("lines", process.execPath, ["-e", script], {
    root: directory,
    directory,
    env: process.env,
    onLine: (line) => lines.push(line),
  });
  // "close" follows the end of both output streams, so every line has been delivered.
  await new Promise((done) => service.child.once("close", done));
  assert.deepEqual(lines, ["one", "two", "three"]);
  assert.equal(await readFile(join(directory, "lines.log"), "utf8"), "one\ntwo\nthree");
});
