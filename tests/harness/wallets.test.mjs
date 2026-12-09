import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { API_DIRECTORY, workerConfig } from "../../scripts/cloudflare.mjs";
import { migrate } from "./d1.mjs";

/** The wallet statements the Worker runs, over the real migrations in a local D1. Every address
 *  here is made up. */
const { statements } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../contracts/reads.json"), "utf8"),
);
const ADDRESS = `0x${"a".repeat(40)}`;

let directory;
let proxy;
let db;

const bind = (name, ...values) => db.prepare(statements[name]).bind(...values);

before(async () => {
  directory = mkdtempSync(join(tmpdir(), "dexera-wallets-"));
  const configPath = join(directory, "wrangler.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      name: "wallets",
      compatibility_date: workerConfig(API_DIRECTORY).compatibility_date,
      d1_databases: [{ binding: "DB", database_name: "DB", database_id: "DB" }],
    }),
  );
  proxy = await getPlatformProxy({ configPath, persist: false });
  db = proxy.env.DB;
  await migrate(db, "DB");
});

beforeEach(async () => {
  await db.prepare("DELETE FROM accounts").run();
  for (const owner of ["ada", "bob"])
    await db
      .prepare(
        "INSERT INTO accounts (id, email, created_at, username, username_key) VALUES (?1, ?1, 0, ?1, ?1)",
      )
      .bind(owner)
      .run();
});

after(async () => {
  await proxy?.dispose();
  rmSync(directory, { recursive: true, force: true });
});

const create = (id, owner, at, { since = 0, max = 20 } = {}) =>
  db.batch([
    bind("challenge_create", id, owner, ADDRESS, `message ${id}`, at, at + 100, since, max),
    bind("challenge_replace", owner, id),
  ]);
/** The message, if this call is the one that took it. */
async function take(id, owner, now) {
  const [read, erased] = await db.batch([
    bind("challenge_read", id, owner, now),
    bind("challenge_erase", id, owner, now),
  ]);
  return erased.meta.changes === 1 ? read.results[0].message : undefined;
}
const link = (id, owner, address = ADDRESS, at = 1, max = 5) =>
  bind("wallet_link", id, owner, address, "Main", at, max).all();
const count = async (table) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;

test("a message is taken once, by its owner, before it expires, and then holds nothing", async () => {
  await create("one", "ada", 10);
  assert.equal(await take("one", "bob", 11), undefined);
  assert.equal(await take("one", "ada", 110), undefined);
  const taken = await Promise.all([1, 2, 3, 4].map(() => take("one", "ada", 11)));
  assert.deepEqual(taken.filter(Boolean), ["message one"]);
  const row = await db.prepare("SELECT * FROM wallet_challenges").first();
  assert.equal(row.address, null);
  assert.equal(row.message, null);
});

test("a newer message replaces the account's earlier one and nobody else's", async () => {
  await create("ada-1", "ada", 10);
  await create("bob-1", "bob", 10);
  await create("ada-2", "ada", 11);
  assert.equal(await take("ada-1", "ada", 12), undefined);
  assert.equal(await take("ada-2", "ada", 12), "message ada-2");
  assert.equal(await take("bob-1", "bob", 12), "message bob-1");
});

test("a full window stores nothing and leaves the waiting message alone", async () => {
  await create("one", "ada", 10, { max: 1 });
  const [created] = await create("two", "ada", 11, { max: 1 });
  assert.equal(created.meta.changes, 0);
  assert.equal(await take("one", "ada", 12), "message one");
  // What was taken still counts.
  const [again] = await create("three", "ada", 12, { max: 1 });
  assert.equal(again.meta.changes, 0);
  const [later] = await create("four", "ada", 12, { since: 11, max: 1 });
  assert.equal(later.meta.changes, 1);
});

test("parallel links never pass the limit, and one account keeps an address once", async () => {
  const addresses = Array.from({ length: 8 }, (_, index) => `0x${String(index).repeat(40)}`);
  const linked = await Promise.all(
    addresses.map((address, index) => link(`wallet-${index}`, "ada", address)),
  );
  assert.equal(linked.filter(({ results }) => results.length === 1).length, 5);
  const kept = linked.find(({ results }) => results.length === 1).results[0];
  const { results } = await link("other-id", "ada", kept.address, 9);
  assert.equal(results[0].id, kept.id);
  assert.equal(results[0].verified_at, 9);
  assert.equal(results[0].linked_at, 1);
  assert.equal(await count("wallets"), 5);
});

test("an address may be linked to two accounts, each reading and changing its own alone", async () => {
  await link("of-ada", "ada");
  await link("of-bob", "bob");
  const own = await bind("wallet_ledgers", "ada").all();
  assert.deepEqual(
    own.results.map(({ id }) => id),
    ["of-ada"],
  );
  // Its row and the index entry that found it.
  assert.equal(own.meta.rows_read, 2);
  assert.equal((await bind("wallet_rename", "of-ada", "bob", "x").run()).meta.changes, 0);
  assert.equal((await bind("wallet_unlink", "of-ada", "bob").run()).meta.changes, 0);
  assert.equal((await bind("wallet_unlink", "of-ada", "ada").run()).meta.changes, 1);
  assert.equal(await count("wallets"), 1);
});

test("nothing about wallets outlives its account", async () => {
  await create("one", "ada", 10);
  await link("of-ada", "ada");
  await db.prepare("DELETE FROM accounts WHERE id = 'ada'").run();
  assert.equal(await count("wallets"), 0);
  assert.equal(await count("wallet_challenges"), 0);
});

test("linking a wallet writes a handful of rows", async () => {
  const results = [
    ...(await create("one", "ada", 10)),
    ...(await db.batch([
      bind("challenge_read", "one", "ada", 11),
      bind("challenge_erase", "one", "ada", 11),
    ])),
    await link("of-ada", "ada"),
  ];
  const written = results.reduce((sum, { meta }) => sum + meta.rows_written, 0);
  assert.ok(written <= 10, `${written} rows`);
});

const step = (owner, now, since, max) => bind("wallet_step", owner, now, since, max).all();
const save = (wallet, owner, revision, body) =>
  bind("wallet_ledger_save", wallet, owner, revision, body).run();

test("steps are counted by the statement that takes them, and a window ends whole", async () => {
  const taken = await Promise.all(Array.from({ length: 6 }, () => step("ada", 100, 1, 4)));
  assert.equal(taken.filter(({ results }) => results.length).length, 4);
  assert.equal((await bind("wallet_steps_since", "ada").first()).created_at, 100);
  assert.equal((await step("bob", 100, 1, 4)).results.length, 1);
  assert.equal((await step("ada", 190, 100, 4)).results.length, 0);
  assert.equal((await step("ada", 200, 101, 4)).results.length, 1);
  assert.equal((await bind("wallet_steps_since", "ada").first()).created_at, 200);
});

test("what was read is stored once a revision, for the owner, and goes with the wallet", async () => {
  await link("of-ada", "ada");
  assert.equal((await save("of-ada", "bob", 0, "x")).meta.changes, 0);
  assert.equal((await save("gone", "ada", 0, "x")).meta.changes, 0);
  assert.equal((await save("of-ada", "ada", 0, "one")).meta.changes, 1);
  assert.equal((await save("of-ada", "ada", 0, "stale")).meta.changes, 0);
  const saves = await Promise.all(["two", "three"].map((body) => save("of-ada", "ada", 1, body)));
  assert.equal(saves.filter(({ meta }) => meta.changes === 1).length, 1);
  const { results } = await bind("wallet_ledger", "of-ada", "ada").all();
  assert.equal(results[0].revision, 2);
  assert.equal((await bind("wallet_ledger", "of-ada", "bob").all()).results.length, 0);
  assert.equal((await bind("wallet_ledgers", "bob").all()).results.length, 0);
  await bind("wallet_unlink", "of-ada", "ada").run();
  assert.equal(await count("wallet_ledgers"), 0);
  // A step that was under way when the wallet was disconnected leaves nothing.
  assert.equal((await save("of-ada", "ada", 2, "late")).meta.changes, 0);
  assert.equal(await count("wallet_ledgers"), 0);
});

test("a step writes two rows and a page view reads a handful", async () => {
  await link("of-ada", "ada");
  await step("ada", 100, 1, 600);
  await save("of-ada", "ada", 0, "x".repeat(200_000));
  const counted = await step("ada", 101, 1, 600);
  const saved = await save("of-ada", "ada", 1, "y".repeat(200_000));
  assert.equal(counted.meta.rows_written + saved.meta.rows_written, 2);
  const read = await bind("wallet_ledgers", "ada").all();
  assert.ok(read.meta.rows_read <= 4, `${read.meta.rows_read} rows`);
});

test("overflow parts commit with the owning wallet revision and jobs survive retries", async () => {
  await link("one", "ada");
  await bind("wallet_ledger_save", "one", "ada", 0, "head").run();
  const write = (owner, rev, part) =>
    db.batch([
      bind("wallet_ledger_part_trim", "one", owner, rev, 3),
      bind("wallet_ledger_part_save", "one", owner, rev, 1, "head"),
      bind("wallet_ledger_part_save", "one", owner, rev, 2, part),
      bind("wallet_ledger_save", "one", owner, rev, ""),
    ]);
  await write("ada", 1, "tail");
  await write("bob", 2, "wrong owner");
  await write("ada", 1, "stale");
  assert.deepEqual(
    (await bind("wallet_ledger", "one", "ada").all()).results.map((row) => row.body),
    ["head", "tail"],
  );
  assert.deepEqual((await bind("wallet_ledgers", "bob").all()).results, []);
  await db.prepare("INSERT INTO wallet_history_backfills(wallet_id) VALUES ('one')").run();
  assert.equal((await bind("wallet_backfill_claim", 1, 3).first()).owner_id, "ada");
  assert.equal(await bind("wallet_backfill_claim", 2, 4).first(), null);
  await bind("wallet_backfill_finish", "one", "bob").run();
  assert.equal((await bind("wallet_backfill_claim", 3, 5).first()).wallet_id, "one");
  await bind("wallet_unlink", "one", "ada").run();
  assert.equal(await count("wallet_history_backfills"), 0);
  assert.equal(await count("wallet_ledger_parts"), 0);
});
