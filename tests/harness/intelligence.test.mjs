import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { API_DIRECTORY, workerConfig } from "../../scripts/cloudflare.mjs";
import { migrate } from "./d1.mjs";

/** The positioning, statistics and source statements the Worker runs (ADR 0020), over the real
 *  market migrations in a local D1. Every figure here is made up. */
const { statements, context } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../contracts/reads.json"), "utf8"),
);

let directory;
let proxy;
let db;

const bind = (name, ...values) => db.prepare(statements[name]).bind(...values);
const WEEK = 7 * 24 * 60 * 60 * 1000;
const TUESDAY = Date.UTC(2026, 11, 1);
const NOW = TUESDAY + 4 * 24 * 60 * 60 * 1000;

/** A week as `worker_entry::d1::intelligence` sends it. */
const week = (market, weeksBack, net = 10) => [
  market,
  TUESDAY - weeksBack * WEEK,
  1000,
  JSON.stringify([
    [1, 2],
    [3, 4],
    [500 + net, 500],
    [5, 6],
    [7, 8],
  ]),
];

/** The state a run records, in `sql::SAVE_STATE`'s order. */
const state = (source, cursor, dayItems = 0) => [
  source,
  "fresh",
  null,
  null,
  NOW,
  NOW,
  0,
  20_793,
  dayItems,
  cursor,
];

before(async () => {
  directory = mkdtempSync(join(tmpdir(), "dexera-context-"));
  const configPath = join(directory, "wrangler.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      name: "context",
      compatibility_date: workerConfig(API_DIRECTORY).compatibility_date,
      d1_databases: [
        { binding: "MARKET_DB", database_name: "MARKET_DB", database_id: "MARKET_DB" },
      ],
    }),
  );
  proxy = await getPlatformProxy({ configPath, persist: false });
  db = proxy.env.MARKET_DB;
  await migrate(db, "MARKET_DB");
});

beforeEach(async () => {
  for (const table of ["cot_reports", "intel_market_stats", "intel_sources"])
    await db.prepare(`DELETE FROM ${table}`).run();
});

after(async () => {
  await proxy?.dispose();
  rmSync(directory, { recursive: true, force: true });
});

test("a positioning run writes a row a week and its state, and a repeat writes nothing", async () => {
  const rows = Array.from({ length: context.positioning_rows_per_run - 1 }, (_, index) =>
    week(index % 2 ? "bitcoin" : "ether", Math.floor(index / 2)),
  );
  const results = await db.batch([
    bind("cot_save_weeks", JSON.stringify(rows), NOW),
    bind("intel_save_state", ...state("cftc_financial", "2026-12-01", rows.length)),
  ]);
  const written = results.reduce((sum, { meta }) => sum + meta.rows_written, 0);
  // A row per week and one for the state: nothing is indexed twice.
  assert.equal(written, rows.length + 1);

  const again = await bind("cot_save_weeks", JSON.stringify(rows), NOW + 1).run();
  assert.equal(again.meta.rows_written, 0, "an unchanged week is not written again");
  // A revision replaces the week.
  const revised = await bind("cot_save_weeks", JSON.stringify([week("bitcoin", 0, 99)]), NOW).run();
  assert.equal(revised.meta.changes, 1);

  const read = await bind("cot_weeks", TUESDAY - 200 * WEEK, context.positioning_read_rows).all();
  assert.equal(read.results.length, rows.length);
  assert.equal(read.results[0].market, "bitcoin");
  assert.ok(
    read.results.every((row, index, all) => index === 0 || row.market >= all[index - 1].market),
  );
  const saved = await bind("intel_source_state", "cftc_financial").first();
  assert.equal(saved.cursor, "2026-12-01");
  assert.equal(saved.day_items, rows.length);

  await bind("cot_expire_weeks", TUESDAY - 10 * WEEK).run();
  const kept = await bind("cot_weeks", 0, context.positioning_read_rows).all();
  assert.ok(kept.results.every((row) => row.report_date >= TUESDAY - 10 * WEEK));
});

test("a statistics run replaces one row and records its state", async () => {
  const detail = JSON.stringify({ instrument: "BTC-PERP" });
  const results = await db.batch([
    bind("stats_save", "BTC-PERP", NOW, detail),
    bind("intel_save_state", ...state("candles", "0", 1)),
  ]);
  const written = results.reduce((sum, { meta }) => sum + meta.rows_written, 0);
  assert.ok(written <= context.stats_rows_per_run, `${written}`);
  await bind("stats_save", "BTC-PERP", NOW + 1, detail).run();
  const all = await bind("stats_all", context.stats_read_rows).all();
  assert.equal(all.results.length, 1);
  assert.equal(all.results[0].instrument, "BTC-PERP");
});
