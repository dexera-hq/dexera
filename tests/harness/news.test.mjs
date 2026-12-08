import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { API_DIRECTORY, workerConfig } from "../../scripts/cloudflare.mjs";
import { migrate } from "./d1.mjs";

/** The news statements the Worker runs, over the real market migrations in a local D1. Every
 *  story here is made up. */
const { statements, news } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../contracts/reads.json"), "utf8"),
);

let directory;
let proxy;
let db;

const bind = (name, ...values) => db.prepare(statements[name]).bind(...values);
const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const NO_CURSOR = [Number.MAX_SAFE_INTEGER, "g"];

/** An article as `worker_entry::d1::news` sends it. */
function article(index, { at = NOW - index * HOUR, topics = ["crypto"], impacts = [] } = {}) {
  const id = index.toString(16).padStart(32, "0");
  return {
    id,
    source: "simulated",
    url: `https://news.example.com/story/${index}`,
    headline: `Story ${index}`,
    summary: "A story about crypto.",
    author: null,
    section: "Cryptocurrency",
    published_at: at,
    ingested_at: NOW,
    // The bits the API filters several categories by; these tests filter by one.
    categories: 0,
    detail: JSON.stringify({ categories: topics, impacts: [], terms: [], provenance: {} }),
    topics,
    impacts,
  };
}

async function save(articles) {
  const rows = JSON.stringify(articles);
  return db.batch([
    bind("news_save_articles", rows),
    bind("news_save_topics", rows),
    bind("news_save_impacts", rows),
  ]);
}

before(async () => {
  directory = mkdtempSync(join(tmpdir(), "dexera-news-"));
  const configPath = join(directory, "wrangler.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      name: "news",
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
  for (const table of ["news_impacts", "news_topics", "news_articles", "intel_sources"])
    await db.prepare(`DELETE FROM ${table}`).run();
});

after(async () => {
  await proxy?.dispose();
  rmSync(directory, { recursive: true, force: true });
});

test("an article writes no more rows than the budget counts", async () => {
  // The most an article holds: three categories and six impacts.
  const impacts = ["BTC-PERP", "ETH-PERP", "SOL-PERP", "XRP-PERP", "BNB-PERP", "PAXG-PERP"].map(
    (instrument) => [instrument, "up", "low"],
  );
  const results = await save([
    article(1, { topics: ["crypto", "macro", "central_banks"], impacts }),
  ]);
  const written = results.reduce((sum, { meta }) => sum + meta.rows_written, 0);
  assert.ok(written <= news.rows_per_article, `${written} > ${news.rows_per_article}`);
  assert.ok(written > 0);
});

test("saving twice stores once", async () => {
  await save([article(1), article(2)]);
  const again = await save([article(1), article(2), article(3)]);
  assert.equal(again[0].meta.changes, 1);
  const known = await bind("news_known", JSON.stringify([article(1).id, article(9).id])).all();
  assert.deepEqual(
    known.results.map((row) => row.id),
    [article(1).id],
  );
});

test("pages run newest first through each index, and the cursor continues", async () => {
  await save([
    article(1, {
      impacts: [
        ["BTC-PERP", "up", "high"],
        ["ETH-PERP", "up", "low"],
      ],
    }),
    article(2, { topics: ["macro"], impacts: [["BTC-PERP", "down", "low"]] }),
    article(3, { topics: ["crypto", "macro"] }),
    article(4, { at: NOW - 3 * HOUR }),
  ]);
  const all = await bind("news_articles", 0, ...NO_CURSOR, 0, null, 3).all();
  assert.deepEqual(
    all.results.map((row) => row.headline),
    ["Story 1", "Story 2", "Story 4"],
  );
  const last = all.results.at(-1);
  const next = await bind("news_articles", 0, last.published_at, last.id, 0, null, 3).all();
  assert.deepEqual(
    next.results.map((row) => row.headline),
    ["Story 3"],
  );
  const market = await bind(
    "news_articles_by_market",
    0,
    ...NO_CURSOR,
    0,
    null,
    10,
    "BTC-PERP",
  ).all();
  assert.deepEqual(
    market.results.map((row) => row.headline),
    ["Story 1", "Story 2"],
  );
  // Several markets: a story that moves both is listed once, newest first.
  const markets = await bind(
    "news_articles_by_markets",
    0,
    ...NO_CURSOR,
    0,
    null,
    10,
    JSON.stringify(["BTC-PERP", "ETH-PERP"]),
  ).all();
  assert.deepEqual(
    markets.results.map((row) => row.headline),
    ["Story 1", "Story 2"],
  );
  const macro = await bind(
    "news_articles_by_category",
    0,
    ...NO_CURSOR,
    0,
    null,
    10,
    "macro",
  ).all();
  assert.deepEqual(
    macro.results.map((row) => row.headline),
    ["Story 2", "Story 3"],
  );
  // The end of a span: no cursor, before a time.
  const until = await bind("news_articles", 0, NOW, "", 0, null, 10).all();
  assert.ok(until.results.every((row) => row.published_at < NOW));
  // The source filter, and a window that starts after everything.
  const other = await bind("news_articles", 0, ...NO_CURSOR, 0, "investinglive", 10).all();
  assert.equal(other.results.length, 0);
  const later = await bind("news_articles", NOW + 1, ...NO_CURSOR, 0, null, 10).all();
  assert.equal(later.results.length, 0);
  // A market page reads about as many rows as it returns, not the table.
  assert.ok(market.meta.rows_read <= 8, `${market.meta.rows_read}`);
});

test("the overview reads one span and expiry removes everything older", async () => {
  await save([
    article(1, { impacts: [["BTC-PERP", "up", "high"]] }),
    article(2, { at: NOW - 40 * HOUR, impacts: [["BTC-PERP", "down", "low"]] }),
    article(3, { at: NOW + 2 * HOUR, impacts: [["BTC-PERP", "down", "high"]] }),
  ]);
  const span = [NOW - 24 * HOUR, NOW + HOUR];
  const impacts = await bind("news_impacts_in", ...span, news.overview_rows).all();
  assert.deepEqual(
    impacts.results.map((row) => row.direction),
    ["up"],
  );
  const topics = await bind("news_topics_in", ...span, news.overview_rows).all();
  assert.equal(topics.results.length, 1);
  assert.equal(topics.results[0].article, article(1).id);
  await db.batch([
    bind("news_expire_impacts", NOW - 24 * HOUR),
    bind("news_expire_topics", NOW - 24 * HOUR),
    bind("news_expire_articles", NOW - 24 * HOUR),
  ]);
  for (const table of ["news_articles", "news_topics", "news_impacts"]) {
    const { results } = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all();
    assert.equal(results[0].n, 2, table);
  }
});

/** Saves `articles` and the source's state checked at `at`, as one run does. */
async function run(articles, { at = NOW, dayArticles = 0, status = "fresh" } = {}) {
  const rows = JSON.stringify(articles);
  const source = [status, 'W/"1"', null, at, NOW, 0, 20833, dayArticles, null, rows];
  return db.batch([
    ...(articles.length
      ? [
          bind("news_save_articles", rows),
          bind("news_save_topics", rows),
          bind("news_save_impacts", rows),
        ]
      : []),
    bind("news_save_source", "simulated", ...source),
  ]);
}

test("a source's state is kept", async () => {
  await run([article(1), article(2, { at: NOW - 30 * HOUR })]);
  await run([], { at: NOW + 1, dayArticles: 2, status: "unchanged" });
  const state = await bind("intel_source_state", "simulated").first();
  assert.equal(state.status, "unchanged");
  assert.equal(state.etag, 'W/"1"');
  assert.equal(state.day_items, 2);
});

test("a run counts only the articles it stored", async () => {
  await run([article(1), article(2)]);
  // A run that overlapped the first prepares one of its articles again and one of its own.
  const again = { ...article(2), ingested_at: NOW + 1 };
  const own = { ...article(3), ingested_at: NOW + 1 };
  await run([again, own], { at: NOW + 1, dayArticles: 2 });
  const state = await bind("intel_source_state", "simulated").first();
  assert.equal(state.day_items, 3);
});
