import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { CRONS } from "../../scripts/cloudflare.mjs";
import {
  cycleOf,
  dailyLedgers,
  jobs,
  measure,
  quantile,
  r2Class,
  report,
} from "../../scripts/usage.mjs";

const READS = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../contracts/reads.json"), "utf8"),
);

test("a cycle runs from the start day to the next, across a year", () => {
  const december = cycleOf(Date.UTC(2026, 11, 11, 13), 12);
  assert.equal(december.start.toISOString(), "2026-11-12T00:00:00.000Z");
  assert.equal(december.next.toISOString(), "2026-12-12T00:00:00.000Z");
  assert.equal(december.days, 30);
  assert.equal(cycleOf(Date.UTC(2026, 11, 12), 12).start.toISOString(), "2026-12-12T00:00:00.000Z");
  const january = cycleOf(Date.UTC(2027, 0, 3), 12);
  assert.equal(january.start.toISOString(), "2026-12-12T00:00:00.000Z");
  assert.equal(january.days, 31);
});

test("the budgets come from the API's manifest, with every ledger", () => {
  const { resources, ledgers, warning_percent } = READS.budgets;
  assert.equal(warning_percent, 75);
  assert.equal(resources.requests.cycle_budget, 8_500_000);
  assert.equal(Math.floor(resources.cpu_ms.cycle_budget / 31), READS.cpu_ms_per_day);
  assert.deepEqual(Object.keys(ledgers).sort(), [
    "dexera",
    "dexera-alerts",
    "dexera-cleanup",
    "dexera-market",
    "dexera-pictures",
    "openrouter-calls",
  ]);
});

test("R2 operations are priced by class, and deletes are free", () => {
  assert.equal(r2Class("PutObject"), "class A");
  assert.equal(r2Class("GetObject"), "class B");
  assert.equal(r2Class("HeadBucket"), "class B");
  assert.equal(r2Class("DeleteObject"), "free");
});

test("quantiles interpolate, and a share flags at the warning", () => {
  assert.equal(quantile([], 0.5), undefined);
  assert.equal(quantile([3, 1, 2], 0.5), 2);
  assert.equal(quantile([0, 10], 0.99), 9.9);
  assert.equal(measure("x", 74, 100).warn, false);
  assert.equal(measure("x", 75, 100).warn, true);
});

test("scheduled runs are grouped by the job their cron names", () => {
  const runs = [
    { cron: CRONS.alerts, cpuTimeUs: 2_000, status: "success" },
    { cron: CRONS.alerts, cpuTimeUs: 40_000, status: "exceededResources" },
    { cron: "0 0 * * *", cpuTimeUs: 1_000, status: "success" },
  ];
  const [alerts, unknown] = jobs(runs);
  assert.deepEqual(
    { name: alerts.name, runs: alerts.runs, max: alerts.max, failed: alerts.failed },
    { name: "alerts", runs: 2, max: 40, failed: 1 },
  );
  assert.equal(unknown.name, "unknown (0 0 * * *)");
});

const now = Date.UTC(2026, 11, 11, 13);
const quiet = {
  cycle: cycleOf(now, 12),
  usage: {
    workers: [
      { dimensions: { scriptName: "dexera-api" }, sum: { requests: 1_000, cpuTimeUs: 5e6 } },
    ],
    failures: [],
    d1: [{ dimensions: { databaseId: "m" }, sum: { rowsRead: 10, rowsWritten: 5 } }],
    r2: [{ dimensions: { actionType: "PutObject" }, sum: { requests: 2 } }],
    runs: [],
  },
  subscriptions: [{ rate_plan: { id: "workers_paid" }, state: "Paid" }],
  policies: [
    {
      product_id: "workers",
      action: "usage_block",
      enabled: true,
      threshold_cents: 1,
      notification_email: "x",
    },
  ],
  databases: [{ uuid: "m", name: "dexera-market", file_size: 1_000 }],
  ledgers: [{ database: "dexera-market", rows: 100, today: 10 }],
  logs: [],
};

test("a quiet cycle raises nothing, and names each database", () => {
  const result = report(quiet, now);
  assert.deepEqual(result.alarms, []);
  assert.equal(result.budgets.find((row) => row.name === "Workers CPU ms").used, 5_000);
  assert.equal(result.budgets.find((row) => row.name === "R2 Class A").used, 2);
  assert.deepEqual(result.perDatabase, [{ name: "dexera-market", read: 10, written: 5 }]);
  assert.deepEqual(result.limit, { cents: 1, email: true });
});

test("model calls are measured against the configured day, not the cycle", () => {
  const daily = dailyLedgers({});
  assert.equal(daily["openrouter-calls"], READS.budgets.daily_ledgers["openrouter-calls"].default);
  assert.equal(dailyLedgers({ AI_DAILY_CALLS: "950" })["openrouter-calls"], 950);
  const spent = daily["openrouter-calls"];
  const result = report(
    { ...quiet, ledgers: [{ database: "openrouter-calls", rows: spent, today: spent }] },
    now,
  );
  assert.deepEqual(result.alarms, ["ledger openrouter-calls at 100.0% of today"]);
});

test("a ledger near its day, a missing plan or no spend limit is raised", () => {
  const daily = Math.floor(READS.budgets.ledgers["dexera-market"] / 30);
  const result = report(
    {
      ...quiet,
      subscriptions: [],
      policies: [],
      ledgers: [{ database: "dexera-market", rows: daily, today: daily }],
    },
    now,
  );
  assert.deepEqual(result.alarms, [
    "ledger dexera-market at 100.0% of today",
    "Workers Paid is not active",
    "no enabled Workers spend limit",
  ]);
});
