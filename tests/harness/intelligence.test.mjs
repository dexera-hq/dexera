import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { localD1 } from "./d1.mjs";

/** The positioning, statistics, funding, meeting and source statements the Worker runs (ADR 0020), over the real
 *  market migrations in a local D1. Every figure here is made up. */
const { statements, context } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../contracts/reads.json"), "utf8"),
);

let local;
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
  local = await localD1("context", ["MARKET_DB"]);
  db = local.env.MARKET_DB;
});

beforeEach(async () => {
  for (const table of [
    "cot_reports",
    "intel_market_stats",
    "intel_funding",
    "intel_meetings",
    "intel_economic_events",
    "intel_sources",
  ])
    await db.prepare(`DELETE FROM ${table}`).run();
});

after(async () => {
  await local?.dispose();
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

test("a funding run replaces one market's row, and the overview reads summaries only", async () => {
  const summary = JSON.stringify({ instrument: "BTC-PERP" });
  // 90 days of hourly rates, about the size a full market stores.
  const series = JSON.stringify({
    instrument: "BTC-PERP",
    start_ms: 0,
    rates: Array.from({ length: 2160 }, () => 0.0000125),
  });
  const results = await db.batch([
    bind("funding_save", "BTC-PERP", NOW, summary, series),
    bind("intel_save_state", ...state("funding", "BTC-PERP", 1)),
  ]);
  const written = results.reduce((sum, { meta }) => sum + meta.rows_written, 0);
  assert.ok(written <= context.funding_rows_per_run, `${written}`);
  const again = await bind("funding_save", "BTC-PERP", NOW + 1, summary, series).run();
  assert.equal(again.meta.rows_written, 1, "the market's row is replaced in place");

  const summaries = await bind("funding_summaries", context.funding_read_rows).all();
  assert.equal(summaries.results.length, 1);
  assert.equal(summaries.results[0].series, undefined, "the rates are not read for the overview");
  const history = await bind("funding_history", "BTC-PERP").first();
  assert.equal(JSON.parse(history.series).rates.length, 2160);
  assert.equal(await bind("funding_history", "ETH-PERP").first(), null);
});

test("a meeting run replaces one bank's row and records its state", async () => {
  const meetings = JSON.stringify([{ bank: "ecb", day: "2026-12-17", projections: true }]);
  const results = await db.batch([
    bind("meetings_save", "ecb", NOW, meetings),
    bind("intel_save_state", ...state("ecb", null, 1)),
  ]);
  const written = results.reduce((sum, { meta }) => sum + meta.rows_written, 0);
  assert.ok(written <= context.meetings_rows_per_run, `${written}`);
  await bind("meetings_save", "ecb", NOW + 1, meetings).run();
  await bind("meetings_save", "boj", NOW, "[]").run();
  const all = await bind("meetings_all", context.meetings_read_rows).all();
  assert.deepEqual(
    all.results.map((row) => row.bank),
    ["boj", "ecb"],
  );
});

test("an economic calendar run upserts changed rows, skips unchanged ones, filters and expires", async () => {
  const detailA = JSON.stringify({
    title: "CPI m/m",
    event_type: "indicator",
    period_ms: NOW - 30 * 86_400_000,
    unit: "percent",
    multiplier: "none",
    digits: 1,
    actual: null,
    forecast: 0.2,
    previous: 0.3,
    revised_previous: null,
    revision: 0,
    tentative: false,
    approximate_time: false,
  });
  const detailB = JSON.stringify({
    title: "GDP MoM",
    event_type: "indicator",
    period_ms: NOW - 30 * 86_400_000,
    unit: "percent",
    multiplier: "none",
    digits: 1,
    actual: 0.3,
    forecast: 0.1,
    previous: 0.2,
    revised_previous: null,
    revision: 0,
    tentative: false,
    approximate_time: false,
  });
  const rows = [
    {
      id: "a:1",
      event_id: "a:us-cpi",
      at_ms: NOW,
      country: "US",
      currency: "USD",
      importance: "high",
      sector: "prices",
      detail: detailA,
    },
    {
      id: "a:2",
      event_id: "a:gb-gdp",
      at_ms: NOW + 3_600_000,
      country: "GB",
      currency: "GBP",
      importance: "medium",
      sector: "gdp",
      detail: detailB,
    },
  ];
  const saved = await db.batch([
    bind("economic_save_events", JSON.stringify(rows), NOW),
    bind("intel_save_state", ...state("economic_calendar", "1:0", rows.length)),
  ]);
  const written = saved.reduce((sum, { meta }) => sum + meta.rows_written, 0);
  // Each inserted event writes table + 2 indexes (3), plus 1 state row.
  assert.ok(written <= rows.length * context.economic_rows_per_event + 1, `${written}`);

  // Unchanged occurrences write zero rows.
  const repeat = await bind("economic_save_events", JSON.stringify(rows), NOW + 60_000).run();
  assert.equal(repeat.meta.rows_written, 0, "unchanged economic events write nothing");

  // Updating actual value replaces the single changed occurrence.
  const released = {
    ...rows[0],
    detail: JSON.stringify({ ...JSON.parse(detailA), actual: 0.4 }),
  };
  const updated = await bind(
    "economic_save_events",
    JSON.stringify([released]),
    NOW + 120_000,
  ).run();
  assert.equal(updated.meta.changes, 1);

  // Filtered span query by country + importance.
  const usHigh = await bind(
    "economic_events",
    NOW - 1000,
    NOW + 7_200_000,
    JSON.stringify(["US"]),
    JSON.stringify(["high"]),
    null,
    context.economic_read_rows,
  ).all();
  assert.equal(usHigh.results.length, 1);
  assert.equal(usHigh.results[0].id, "a:1");

  // Series history query.
  const series = await bind(
    "economic_event_history",
    "a:us-cpi",
    context.economic_history_prints,
  ).all();
  assert.equal(series.results.length, 1);
  assert.equal(JSON.parse(series.results[0].detail).actual, 0.4);

  // Distinct countries query.
  const countries = await bind("economic_countries", context.economic_countries_rows).all();
  assert.deepEqual(
    countries.results.map((r) => `${r.country}:${r.currency}`),
    ["GB:GBP", "US:USD"],
  );

  // Expiry deletes old occurrences only.
  await bind("economic_expire_events", NOW + 1).run();
  const after = await bind(
    "economic_events",
    0,
    NOW + 7_200_000,
    null,
    null,
    null,
    context.economic_read_rows,
  ).all();
  assert.deepEqual(
    after.results.map((r) => r.id),
    ["a:2"],
  );
});
