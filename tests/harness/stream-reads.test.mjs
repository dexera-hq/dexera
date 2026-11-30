import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { API_DIRECTORY, workerConfig } from "../../scripts/cloudflare.mjs";

/**
 * What open streams and the ingester read, counted by a local D1 as Cloudflare counts it: the
 * statements the Worker runs, over the real migrations, in a database where each owner and room
 * has history that must not be read. The API exports the statements, their pace and the plan
 * (contracts/reads.json); apps/api/tests/alerts.rs and chat.rs hold the streams to that pace.
 */
const contract = (name) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../../contracts", name), "utf8"));
const READS = contract("reads.json");
const KINDS = JSON.stringify(contract("openapi.json").components.schemas.NotificationKind.enum);
const DAY = 24 * 60 * 60;

const ALERTS = 20;
const HISTORY = 200;
const MARKETS = 195;

let directory;
let proxy;
let db;
let market;

/** Each statement of a migration; a trigger's body holds semicolons of its own. */
function statements(script) {
  return script
    .replace(/--.*$/gm, "")
    .split(/;\s*\n(?!\s*END)/)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

async function migrate(database, name) {
  const { migrations_dir } = workerConfig(API_DIRECTORY).d1_databases.find(
    ({ binding }) => binding === name,
  );
  const path = resolve(API_DIRECTORY, migrations_dir);
  for (const file of readdirSync(path).sort()) {
    for (const statement of statements(readFileSync(join(path, file), "utf8"))) {
      await database.prepare(statement).run();
    }
  }
}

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

test("a quiet alert stream reads one row a second", async () => {
  assert.equal((await rows(db, "alert_version", "ada")).read, 1);
  assert.equal((await rows(db, "session_active", "ada", 5)).read, 1);
});

test("opening an alert stream reads a row per alert and none of the older notifications", async () => {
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

test("a day of one tab with 20 alerts and a room stays under 5% of the free plan", async () => {
  const read = async (name, ...values) => (await rows(db, name, ...values)).read;
  const session = await read("session_active", "ada", 5);
  const revision = await read("room_revision", "room");
  const typing = await read("room_typing", "room", "ada", 11, READS.room.typists);
  // Reading whose session it is takes two rows, and a public room one.
  const alerts =
    (await read("alert_version", "ada")) * (DAY / READS.alerts.poll_seconds) +
    session * (DAY / READS.check_seconds) +
    (DAY / READS.alerts.shortest_seconds) * (2 + session + (await read("owner_alerts", "ada")) + 2);
  const room =
    revision * (DAY / READS.room.poll_seconds) +
    typing * (DAY / (READS.room.poll_seconds * READS.room.typing_every)) +
    (session + 1) * (DAY / READS.check_seconds) +
    (DAY / READS.room.shortest_seconds) * (2 + 1 + session + 1);
  const share = (alerts + room) / READS.rows_read_per_day;
  assert.ok(share < 0.05, `${Math.round(alerts)} + ${Math.round(room)}: ${share * 100}%`);
});

test("a day of one visible watchlist stays under 2% of the requests and 0.5% of the reads", async () => {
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
    assert.ok(share.rows < 0.005, `${read} rows: ${share.rows * 100}%`);
  }
  // Even if Cloudflare counted the API's half of each request, which its pricing says it does not.
  assert.ok((2 * DAY) / shortest_seconds / READS.requests_per_day < 0.02);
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
