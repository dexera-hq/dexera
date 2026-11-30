import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseStat, pressure, startMonitor } from "../../scripts/monitor.mjs";

test("process and pressure lines are read, whatever the process is called", () => {
  const fields = "D 1 42 42 0 -1 4194304 10 0 7 0 30 12 0 0 20 0 4 0 100 5 6";
  assert.deepEqual(parseStat(`99 (tokio) runtime (w) ${fields}`), {
    name: "tokio) runtime (w",
    state: "D",
    group: 42,
    majorFaults: 7,
    cpuTicks: 42,
  });
  assert.equal(
    pressure("some avg10=1.25 avg60=0.50 avg300=0.1 total=9\nfull avg10=9.00 avg60=0"),
    1.25,
  );
  assert.ok(Number.isNaN(pressure(undefined)));
});

test("a stalled probe is reported and sampled while it waits, without what it returned", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "dexera-monitor-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  let held = true;
  const server = createServer((_, response) =>
    setTimeout(() => response.end("private"), held ? 2500 : 0),
  );
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  context.after(() => server.close());
  let reported;
  const report = new Promise((done) => {
    reported = done;
  });
  const monitor = startMonitor({
    directory,
    probes: { api: `http://127.0.0.1:${server.address().port}/` },
    groups: () => [],
    report: reported,
  });
  assert.match(await report, /^api took [\d.]+s from .*; see machine\.jsonl$/);
  held = false;
  await monitor.stop();
  const text = await readFile(join(directory, "machine.jsonl"), "utf8");
  const lines = text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.ok(lines.some((line) => line.probes.api?.waiting >= 1000));
  assert.ok(lines.some((line) => "took" in line.probes.disk));
  assert.doesNotMatch(text, /private/);
});
