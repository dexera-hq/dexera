import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { API_DIRECTORY, WEB_DIRECTORY, workerConfig } from "../../scripts/cloudflare.mjs";
import { localD1 } from "./d1.mjs";

/**
 * Dexera stays inside what Workers Paid includes (ADR 0022). The API exports its budgets
 * (contracts/reads.json); each Worker caps its CPU time a request, so a runaway costs a bounded
 * amount (docs/engineering/deployment.md, cost incidents).
 */
const READS = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../contracts/reads.json"), "utf8"),
);

/** Included a billing cycle, from Cloudflare's pricing pages, read on 2026-12-09. */
const INCLUDED = {
  requests: 10_000_000,
  cpu_ms: 30_000_000,
  rows_read: 25_000_000_000,
  rows_written: 50_000_000,
};

test("a cycle of every daily budget stays within its margin of what is included", () => {
  const cycle = 31;
  // Workers requests and CPU stop at the spend limit's first cent, so they keep 15% back.
  assert.ok(READS.requests_per_day * cycle <= 0.85 * INCLUDED.requests);
  assert.ok(READS.cpu_ms_per_day * cycle <= 0.85 * INCLUDED.cpu_ms);
  // D1 has no spend limit; Dexera's guard stops its writers at 90%.
  assert.ok(READS.rows_read_per_day * cycle <= 0.9 * INCLUDED.rows_read);
  assert.ok(READS.rows_written_per_day * cycle <= 0.9 * INCLUDED.rows_written);
  assert.ok(READS.scheduled_rows_written_per_day < READS.rows_written_per_day);
  assert.ok(READS.cycle_start_day >= 1 && READS.cycle_start_day <= 28);
});

test("each Worker caps its CPU time near what it needs, never at the plan's default", () => {
  const ceilings = {
    api: workerConfig(API_DIRECTORY).limits?.cpu_ms,
    web: workerConfig(WEB_DIRECTORY).limits?.cpu_ms,
  };
  for (const [worker, ceiling] of Object.entries(ceilings)) {
    assert.ok(Number.isInteger(ceiling), `${worker} sets limits.cpu_ms`);
    assert.ok(ceiling >= 500 && ceiling <= 1_000, `${worker}: ${ceiling} ms`);
  }
});

let local;
before(async () => {
  local = await localD1("budget", ["DB"]);
});
after(() => local?.dispose());

const statement = (name, ...values) => local.env.DB.prepare(READS.statements[name]).bind(...values);

test("a ledger adds up by day, and its cycle from its first day", async () => {
  const add = async (day, ledger, rows) =>
    (await statement("budget_add", day, ledger, rows).first()).rows;
  assert.equal(await add("2026-12-11", "dexera-market", 500), 500);
  assert.equal(await add("2026-12-12", "dexera-market", 40), 40);
  assert.equal(await add("2026-12-12", "dexera-market", 2), 42);
  assert.equal(await add("2026-12-12", "dexera-pictures", 1), 1);
  const spent = await statement("budget_spent", "2026-12-12", "dexera-market").first();
  assert.equal(spent.rows, 42);
  const none = await statement("budget_spent", "2026-12-13", "dexera-market").first();
  assert.equal(none, null);
  const cycle = await statement("budget_spent_since", "2026-12-12", "dexera-market").first();
  assert.equal(cycle.rows, 42);
  const all = await statement("budget_spent_since", "2026-11-12", "dexera-market").first();
  assert.equal(all.rows, 542);
  // Reading a day touches its one row.
  const { meta } = await statement("budget_spent", "2026-12-12", "dexera-market").run();
  assert.ok(meta.rows_read <= 1, `${meta.rows_read}`);
});

test("marking a day spent raises its count to the budget and never lowers it", async () => {
  const mark = (day, rows) => statement("budget_mark_spent", day, "dexera", rows).run();
  const spent = async (day) => (await statement("budget_spent", day, "dexera").first()).rows;
  await mark("2026-12-20", 1_000);
  assert.equal(await spent("2026-12-20"), 1_000);
  await statement("budget_add", "2026-12-21", "dexera", 30).run();
  await mark("2026-12-21", 1_000);
  assert.equal(await spent("2026-12-21"), 1_000);
  await statement("budget_add", "2026-12-22", "dexera", 1_500).run();
  await mark("2026-12-22", 1_000);
  assert.equal(await spent("2026-12-22"), 1_500);
});
