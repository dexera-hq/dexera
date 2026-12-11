import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { API_DIRECTORY, workerConfig } from "../../scripts/cloudflare.mjs";
import { migrate } from "./d1.mjs";

/**
 * What open streams, tabs' alert checks, the alert job and the ingester read, counted by a local
 * D1 as Cloudflare counts it: the statements the Worker runs, over the real migrations, in a
 * database where each owner and room has history that must not be read. The API exports the
 * statements, their pace and the budgets (contracts/reads.json); apps/api/tests/alerts.rs and
 * chat.rs hold the checks and streams to that pace.
 */
const contract = (name) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../../contracts", name), "utf8"));
const READS = contract("reads.json");
const KINDS = JSON.stringify(contract("openapi.json").components.schemas.NotificationKind.enum);
const DAY = 24 * 60 * 60;

const ALERTS = 20;
/** Accounts at the most alerts each, for the alert job: a scale far past today's. */
const JOB_ACCOUNTS = 100;
const MAX_ALERTS = contract("openapi.json")["x-dexera"].limits.alerts;
const HISTORY = 200;
const MARKETS = 195;

let directory;
let proxy;
let db;
let market;

const run = (statement, ...values) =>
  db
    .prepare(statement)
    .bind(...values)
    .run();

async function rows(database, name, ...values) {
  const { meta, results } = await database
    .prepare(READS.statements[name])
    .bind(...values)
    .all();
  return { read: meta.rows_read, results };
}

const version = async (owner) => (await rows(db, "alert_version", owner)).results[0].alert_version;

before(async () => {
  directory = mkdtempSync(join(tmpdir(), "dexera-reads-"));
  const configPath = join(directory, "wrangler.json");
  const d1 = (binding) => ({ binding, database_name: binding, database_id: binding });
  writeFileSync(
    configPath,
    JSON.stringify({
      name: "stream-reads",
      compatibility_date: workerConfig(API_DIRECTORY).compatibility_date,
      d1_databases: [d1("DB"), d1("MARKET_DB")],
    }),
  );
  proxy = await getPlatformProxy({ configPath, persist: false });
  db = proxy.env.DB;
  market = proxy.env.MARKET_DB;
  await migrate(db, "DB");
  await migrate(market, "MARKET_DB");
  for (const owner of ["ada", "bob", "cyd"]) {
    await run(
      "INSERT INTO accounts (id, email, created_at, username, username_key) VALUES (?1, ?1, 0, ?1, ?1)",
      owner,
    );
    await run("INSERT INTO sessions VALUES (?1, ?1, 0, 1000)", owner);
  }
  for (let index = 0; index < ALERTS; index += 1) {
    await run(
      "INSERT INTO alerts (id, owner_id, instrument, metric, condition, level, frequency, status, created_at, updated_at) VALUES (?, 'ada', 'BTC-PERP', 'price', 'crossing', 1, 'once', 'active', ?, 0)",
      `alert-${index}`,
      index,
    );
  }
  const series = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${HISTORY})`;
  await run(
    `${series} INSERT INTO notifications (owner_id, kind, created_at) SELECT 'ada', 'alert', i FROM n`,
  );
  for (const owner of ["ada", "bob"])
    await run("INSERT INTO watchlists (owner_id, revision, lists) VALUES (?1, 1, '[]')", owner);
  await run("INSERT INTO chat_rooms VALUES ('room', 'room', 'room', 'ada', NULL, 0)");
  await run(
    `${series} INSERT INTO chat_messages (room_id, author_id, body, created_at, revision) SELECT 'room', 'ada', 'x', i, i FROM n`,
  );
  // Marks of people who closed the tab while typing stay until the daily cleanup.
  await run("INSERT INTO chat_typing SELECT 'room', id, 0, 10 FROM accounts");
  await market
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${MARKETS}) INSERT INTO market_instruments SELECT 'market-' || i, 'c', 'b', 'n', 'q', 'perpetual', 1, 'v', i, i > 20, 0, NULL, NULL FROM n`,
    )
    .run();
  // The first 20 markets were delisted long ago, so their copies are the oldest.
  await market
    .prepare(
      'INSERT INTO market_syncs SELECT m.id, i.value, m.position, NOT m.listed FROM market_instruments AS m, json_each(\'["1h","4h","1d"]\') AS i',
    )
    .run();
});

after(async () => {
  await proxy?.dispose();
  rmSync(directory, { recursive: true, force: true });
});

test("a quiet alert check reads one row besides the session", async () => {
  assert.equal((await rows(db, "alert_version", "ada")).read, 1);
  assert.equal((await rows(db, "session_active", "ada", 5)).read, 1);
});

test("a check that finds a change reads a row per alert and none of the older notifications", async () => {
  const alerts = await rows(db, "owner_alerts", "ada");
  assert.equal(alerts.results.length, ALERTS);
  assert.equal(alerts.read, ALERTS);
  assert.ok(
    (await rows(db, "new_notifications", "ada", HISTORY, READS.alerts.batch, KINDS)).read <= 1,
  );
});

test("a quiet room reads one row for its messages and one for who is typing", async () => {
  assert.equal((await rows(db, "room_revision", "room")).read, 1);
  const typing = await rows(db, "room_typing", "room", "ada", 11, READS.room.typists);
  assert.equal(typing.results.length, 0);
  assert.ok(typing.read <= 1, `${typing.read} rows`);
});

test("people typing are found, except the one asking", async () => {
  const typing = await rows(db, "room_typing", "room", "ada", 5, READS.room.typists);
  assert.deepEqual(typing.results.map(({ account_id }) => account_id).sort(), ["bob", "cyd"]);
});

test("a day of one tab with 20 alerts and a room reads under 0.1% of the daily read budget", async () => {
  const read = async (name, ...values) => (await rows(db, name, ...values)).read;
  const session = await read("session_active", "ada", 5);
  const revision = await read("room_revision", "room");
  const typing = await read("room_typing", "room", "ada", 11, READS.room.typists);
  // Reading whose session it is takes two rows, and a public room one. A shown tab checks for
  // alerts every few seconds, and, at most once a minute when the job changes something, reads
  // them all again.
  const checks = DAY / READS.alerts.check_seconds;
  const alerts =
    checks * (2 + (await read("alert_version", "ada"))) +
    (DAY / 60) * ((await read("owner_alerts", "ada")) + 2);
  const room =
    revision * (DAY / READS.room.poll_seconds) +
    typing * (DAY / (READS.room.poll_seconds * READS.room.typing_every)) +
    (session + 1) * (DAY / READS.check_seconds) +
    (DAY / READS.room.shortest_seconds) * (2 + 1 + session + 1);
  const share = (alerts + room) / READS.rows_read_per_day;
  assert.ok(share < 0.001, `${Math.round(alerts)} + ${Math.round(room)}: ${share * 100}%`);
});

test("a day of one visible watchlist stays under 2% of the daily request budget and 0.01% of the read budget", async () => {
  const read = async (name, ...values) => (await rows(db, name, ...values)).read;
  const session = await read("session_active", "ada", 5);
  const lists = await read("owner_watchlists", "ada");
  assert.equal(lists, 1);
  const { shortest_seconds, shortest_blind_seconds, poll_seconds } = READS.watchlist;
  assert.ok(poll_seconds <= 5, "prices are as fresh as when the panel polled");
  // Reading whose session it is takes two rows, and an isolate that only serves this asks whether
  // the catalog changed once a minute.
  const catalog = (await rows(market, "market_state")).read * (DAY / 60);
  const checks = session * (DAY / READS.check_seconds);
  // The shorter ones are those that find no price.
  for (const seconds of [shortest_seconds, shortest_blind_seconds]) {
    const opened = DAY / seconds;
    const read = opened * (2 + lists + session) + checks + catalog;
    const share = {
      requests: opened / READS.requests_per_day,
      rows: read / READS.rows_read_per_day,
    };
    assert.ok(share.requests < 0.02, `${opened} requests: ${share.requests * 100}%`);
    assert.ok(share.rows < 0.0001, `${read} rows: ${share.rows * 100}%`);
  }
  // Even if Cloudflare counted the API's half of each request, which its pricing says it does not.
  assert.ok((2 * DAY) / shortest_seconds / READS.requests_per_day < 0.02);
});

test("a day of the alert job at 100 accounts of 100 alerts reads under 3% of the daily read budget", async () => {
  // Owners need accounts; the job reads them all, whatever their owner or status.
  const owners = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${JOB_ACCOUNTS})`;
  await run(
    `${owners} INSERT INTO accounts (id, email, created_at, username, username_key) SELECT 'job-' || i, 'job-' || i, 0, 'job-' || i, 'job-' || i FROM n`,
  );
  const each = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${MAX_ALERTS})`;
  // Levels 1 to 100 above a price below them all, on two markets. Every tenth alert already
  // triggered: the job neither reads nor counts it.
  await run(
    `${each} INSERT INTO alerts (id, owner_id, instrument, metric, condition, level, frequency, status, side, created_at, updated_at) SELECT 'job-' || a.id || '-' || n.i, a.id, CASE WHEN n.i % 2 = 0 THEN 'BTC-PERP' ELSE 'ETH-PERP' END, 'price', 'crossing', n.i, 'once', CASE WHEN n.i % 10 = 0 THEN 'triggered' ELSE 'active' END, 'below', n.i, n.i FROM n, accounts AS a WHERE a.id LIKE 'job-%'`,
  );
  const armed = (
    await db.prepare("SELECT COUNT(*) AS count FROM alerts WHERE status = 'active'").first()
  ).count;
  const groups = await rows(db, "armed_groups", "active", READS.alerts.job_groups);
  assert.equal(
    groups.results.reduce((sum, { count }) => sum + count, 0),
    armed,
  );
  // The index alone, one entry an armed alert and the one that ends them.
  assert.ok(groups.read <= armed + 1, `${groups.read} rows of ${armed}`);
  // Each due alert is read in its index, in its table and again where they are sorted, beside
  // the entry that ends each index range.
  const near = ({ read, results }) => read <= 3 * results.length + 10;
  // Alerts with no side are read only on markets with a value: BTC has one, ETH none.
  const valued = [["BTC-PERP", "price"]];
  const due = (bounds, markets = valued) =>
    rows(
      db,
      "due_alerts",
      "active",
      JSON.stringify(bounds),
      1_000_000,
      READS.alerts.job_due,
      JSON.stringify(markets),
    );
  // A quiet minute: no market reached a level. It reads only the other owners' alerts, which have
  // no side yet, whatever the job's accounts hold.
  const quiet = await due([]);
  assert.equal(quiet.results.length, ALERTS);
  assert.ok(quiet.results.every(({ side }) => side === null));
  assert.ok(near(quiet), `${quiet.read} rows`);
  // With no value on their market, they are not returned, so they never fill a run.
  assert.equal((await due([], [])).results.length, 0);
  // BTC reached 10.5: the five levels from 2 to 10 it crossed on BTC, and no other.
  const reached = await due([["BTC-PERP", "price", 0.5, 10.5]]);
  const crossed = reached.results.filter(({ owner_id }) => owner_id === "job-1");
  assert.deepEqual(
    crossed.map(({ level }) => level).sort((a, b) => a - b),
    [2, 4, 6, 8],
  );
  assert.ok(near(reached), `${reached.read} rows`);
  // Alerts with no side come after those that may fire.
  const sides = reached.results.map(({ side }) => side === null);
  assert.ok(sides.indexOf(true) > sides.lastIndexOf(false), "unsided last");
  const share = ((groups.read + quiet.read) * (DAY / 60)) / READS.rows_read_per_day;
  assert.ok(share < 0.03, `${groups.read} rows a run: ${share * 100}%`);
  // A trigger's write at its most: an alert with no side yet and an expiry leaves all three of
  // the job's indexes, beside its row; then the notification with its indexes, and the version its
  // trigger moves.
  const [alert, other] = reached.results.filter(({ owner_id }) => owner_id.startsWith("job-"));
  await run(
    "UPDATE alerts SET side = NULL, expires_at = 1000000000 WHERE id IN (?1, ?2)",
    alert.id,
    other.id,
  );
  const { meta: changed } = await run(
    "UPDATE alerts SET status = 'triggered', side = 'above', trigger_count = 1, last_triggered_at = 1, last_value = 10.5, updated_at = 1, claim = 'c', revision = revision + 1 WHERE id = ?1",
    alert.id,
  );
  const { meta: noticed } = await run(
    "INSERT INTO notifications (owner_id, kind, alert_id, instrument, metric, condition, level, value, created_at) VALUES (?1, 'alert', ?2, 'BTC-PERP', 'price', 'crossing', 2, 10.5, 1)",
    alert.owner_id,
    alert.id,
  );
  assert.ok(
    changed.rows_written + noticed.rows_written <= READS.alerts.rows_per_trigger,
    `${changed.rows_written} + ${noticed.rows_written} rows`,
  );
  // Any other change at its most: an expiry, from no side, and the version with it.
  const { meta: expired } = await run(
    "UPDATE alerts SET status = 'expired', updated_at = 1, claim = 'c', revision = revision + 1 WHERE id = ?1",
    other.id,
  );
  const { meta: versioned } = await run(
    "UPDATE accounts SET alert_version = alert_version + 1 WHERE id = ?1",
    other.owner_id,
  );
  assert.ok(
    expired.rows_written + versioned.rows_written <= READS.alerts.rows_per_change,
    `${expired.rows_written} + ${versioned.rows_written} rows`,
  );
  await run("DELETE FROM notifications WHERE owner_id LIKE 'job-%'");
  await run("DELETE FROM alerts WHERE owner_id LIKE 'job-%'");
  await run("DELETE FROM accounts WHERE id LIKE 'job-%'");
});

test("the version moves with every notification, for its owner alone", async () => {
  const [ada, bob] = [await version("ada"), await version("bob")];
  const { meta } = await run(
    "INSERT INTO notifications (owner_id, kind, created_at) VALUES ('bob', 'mention', 0)",
  );
  assert.equal(await version("bob"), bob + 1);
  assert.equal(await version("ada"), ada);
  // The row and its five indexes, as before the trigger, and the version.
  assert.ok(meta.rows_written <= 8, `${meta.rows_written} rows`);
});

test("an idle ingester run reads a few rows, however many markets are stored", async () => {
  assert.equal((await rows(market, "market_state")).read, 1);
  const none = await rows(market, "due_syncs", "1h", 20, READS.ingester.due_per_interval);
  assert.equal(none.results.length, 0);
  assert.ok(none.read <= 2, `${none.read} rows`);
  const due = await rows(market, "due_syncs", "1h", 190, READS.ingester.due_per_interval);
  assert.equal(due.results.length, READS.ingester.due_per_interval);
  assert.ok(due.results.every(({ listed }) => listed === 1));
  assert.ok(due.read <= 20, `${due.read} rows`);
  assert.equal((await rows(market, "market_instruments")).read, MARKETS);
});

test("the alert job reads one catalog row for each market it watches", async () => {
  const ids = ["market-1", "market-30", "missing"];
  const watched = await rows(market, "market_instruments_of", JSON.stringify(ids));
  assert.deepEqual(watched.results.map(({ id }) => id).sort(), ["market-1", "market-30"]);
  // Each id from the JSON array and its key lookup, never the catalog's.
  assert.ok(watched.read <= 3 * ids.length, `${watched.read} rows of ${MARKETS}`);
});

test("the alert job tells no stored catalog from markets it lacks in one row", async () => {
  const stored = await rows(market, "market_has_instruments");
  assert.equal(stored.results[0].stored, 1);
  assert.ok(stored.read <= 1, `${stored.read} rows of ${MARKETS}`);
});
