import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { API_DIRECTORY, workerConfig } from "../../scripts/cloudflare.mjs";
import { migrate } from "./d1.mjs";

const { statements } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../contracts/reads.json"), "utf8"),
);
let directory, proxy, db;
const bind = (name, ...values) => db.prepare(statements[name]).bind(...values);
before(async () => {
  directory = mkdtempSync(join(tmpdir(), "dexera-journal-"));
  const configPath = join(directory, "wrangler.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      name: "journal",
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
  for (const owner of ["ada", "bob"]) {
    await db
      .prepare(
        "INSERT INTO accounts (id,email,created_at,username,username_key) VALUES (?1,?1,0,?1,?1)",
      )
      .bind(owner)
      .run();
    await db
      .prepare(
        "INSERT INTO wallets (id,owner_id,address,name,linked_at,verified_at) VALUES (?1,?2,?3,'Main',0,0)",
      )
      .bind(`wallet-${owner}`, owner, `0x${(owner === "ada" ? "a" : "b").repeat(40)}`)
      .run();
  }
});
after(async () => {
  await proxy?.dispose();
  rmSync(directory, { recursive: true, force: true });
});
const trade = (number) =>
  JSON.stringify({ wallet_id: "wallet-ada", trade_number: number, asset: "BTC", net_pnl: "15.00" });
const save = (
  number,
  version,
  expected = null,
  limit = 2,
  owner = "ada",
  wallet = "wallet-ada",
  snapshot = trade(number),
) =>
  bind(
    "journal_save",
    owner,
    wallet,
    number,
    version,
    `notes ${version}`,
    JSON.stringify(["Review"]),
    snapshot,
    1,
    2,
    expected,
    limit,
  ).run();
const get = (number, owner = "ada", wallet = "wallet-ada") =>
  bind("journal_get", owner, wallet, number).first();
const remove = (number, version, owner = "ada") =>
  bind("journal_delete", owner, "wallet-ada", number, version).run();
test("all reads and mutations enforce owner and wallet ownership", async () => {
  assert.equal((await save(1, "one")).meta.changes, 1);
  assert.equal(await get(1, "bob"), null);
  assert.equal((await save(1, "foreign", "one", 2, "bob")).meta.changes, 0);
  assert.equal((await remove(1, "one", "bob")).meta.changes, 0);
  assert.equal((await bind("journal_list", "bob", 200).all()).results.length, 0);
  assert.equal((await get(1)).notes, "notes one");
});
test("concurrent first writes and updates each have exactly one winner", async () => {
  const first = await Promise.all([save(1, "a"), save(1, "b")]);
  assert.deepEqual(first.map((result) => result.meta.changes).sort(), [0, 1]);
  const version = (await get(1)).version;
  const updates = await Promise.all([save(1, "c", version), save(1, "d", version)]);
  assert.deepEqual(updates.map((result) => result.meta.changes).sort(), [0, 1]);
  assert.notEqual((await get(1)).version, version);
});
test("capacity is atomic, updates work at capacity and deletion frees a slot", async () => {
  await save(1, "one");
  const writes = await Promise.all([save(2, "two"), save(3, "three")]);
  assert.deepEqual(writes.map((result) => result.meta.changes).sort(), [0, 1]);
  assert.equal(
    (await save(1, "edited", "one", 2, "ada", "wallet-ada", '{"forged":"ignored"}')).meta.changes,
    1,
  );
  assert.equal((await get(1)).trade, trade(1), "updates cannot rewrite the recorded trade");
  await remove(1, "edited");
  assert.equal((await save(4, "four")).meta.changes, 1);
});
test("old versions cannot change or delete a recreated entry", async () => {
  await save(1, "old");
  await remove(1, "old");
  await save(1, "new");
  assert.equal((await save(1, "stale", "old")).meta.changes, 0);
  assert.equal((await remove(1, "old")).meta.changes, 0);
  assert.equal((await get(1)).version, "new");
});
test("wallet removal cascades and no write can recreate orphaned notes", async () => {
  await save(1, "one");
  await db.prepare("DELETE FROM wallets WHERE id='wallet-ada'").run();
  assert.equal(await get(1), null);
  assert.equal((await save(1, "late")).meta.changes, 0);
});
