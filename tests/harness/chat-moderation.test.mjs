import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { adminStatements } from "../../scripts/admin.mjs";
import { API_DIRECTORY, workerConfig } from "../../scripts/cloudflare.mjs";

/**
 * The statements moderation runs, as the Worker exports them (contracts/reads.json), on a local D1:
 * that an action lands only while what it was decided on still holds, whole or not at all, and what
 * each costs. The database starts as today's, filled before the migration, so moving to it is
 * tested too, and the previous Worker's own statements still run after it.
 */
const { statements: SQL } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../contracts/reads.json"), "utf8"),
);
const MIGRATION = "0007_chat_moderation.sql";

let directory;
let proxy;
let db;
let claims = 0;

const statements = (script) =>
  script
    .replace(/--.*$/gm, "")
    .split(/;\s*\n(?!\s*END)/)
    .map((statement) => statement.trim())
    .filter(Boolean);

const prepare = (statement, ...values) => db.prepare(statement).bind(...values);
const run = (statement, ...values) => prepare(statement, ...values).run();
const first = (statement, ...values) => prepare(statement, ...values).first();
const all = async (statement, ...values) => (await prepare(statement, ...values).all()).results;

async function migrate(files) {
  const { migrations_dir } = workerConfig(API_DIRECTORY).d1_databases.find(
    ({ binding }) => binding === "DB",
  );
  const path = resolve(API_DIRECTORY, migrations_dir);
  for (const file of readdirSync(path).sort().filter(files)) {
    for (const statement of statements(readFileSync(join(path, file), "utf8"))) {
      await db.prepare(statement).run();
    }
  }
}

const facts = (actor, target, room) => first(SQL.facts, actor, target, room);

/** Claims an action and runs its effects in one transaction, as the adapter does. */
async function act({ actor, target, room, seen, effects = [], message = null, ...more }) {
  const claim = `claim-${claims++}`;
  const factsRoom = "factsRoom" in more ? more.factsRoom : room;
  const results = await db.batch([
    prepare(
      SQL.claim,
      claim,
      more.action ?? "ban",
      "owner",
      actor,
      target,
      room,
      message,
      null,
      null,
      null,
      more.at ?? Date.now(),
      more.report ?? null,
      seen.actor,
      seen.target,
      more.maxOwned ?? null,
      more.lastAdmin ?? 0,
      factsRoom,
    ),
    ...effects.map(([name, ...values]) => prepare(SQL[name], claim, ...values)),
  ]);
  return { done: results[0].meta.changes > 0, results };
}

before(async () => {
  directory = mkdtempSync(join(tmpdir(), "dexera-moderation-"));
  const configPath = join(directory, "wrangler.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      name: "chat-moderation",
      compatibility_date: workerConfig(API_DIRECTORY).compatibility_date,
      d1_databases: [{ binding: "DB", database_name: "DB", database_id: "DB" }],
    }),
  );
  proxy = await getPlatformProxy({ configPath, persist: false });
  db = proxy.env.DB;
  await migrate((file) => file < MIGRATION);
  for (const id of ["ada", "bob", "cyd", "dan"])
    await run(
      "INSERT INTO accounts (id, email, created_at, username, username_key) VALUES (?1, ?1, 0, ?1, ?1)",
      id,
    );
  await run("INSERT INTO chat_rooms VALUES ('hall', 'Hall', 'hall', 'ada', NULL, 0)");
  await run("INSERT INTO chat_rooms VALUES ('den', 'Den', 'den', 'ada', 'digest', 0)");
  await run("INSERT INTO chat_members VALUES ('den', 'bob', 0)");
  await run(
    "INSERT INTO chat_messages (id, room_id, author_id, body, created_at, revision) VALUES (1, 'den', 'bob', 'hello', 5, 1), (2, 'hall', 'bob', 'hi', 5, 1)",
  );
  await migrate((file) => file === MIGRATION);
});

beforeEach(async () => {
  await run("DELETE FROM chat_standings");
  await run("UPDATE accounts SET staff_role = NULL, chat_suspended_until = NULL");
  await run("UPDATE chat_rooms SET owner_id = 'ada'");
  await run("DELETE FROM chat_members");
  await run("INSERT INTO chat_members VALUES ('den', 'bob', 0)");
});

after(async () => {
  await proxy?.dispose();
  rmSync(directory, { recursive: true, force: true });
});

const opens = async (room, account) => (await first(SQL.accessible_room, room, account)) !== null;

const remove = (room, target, kind = "removed") => [
  ["shut_out", room, target, kind, 2],
  ["drop_member", room, target],
  ["drop_typing", room, target],
  ["drop_notices", room, target],
  ["mark", room, target, 9],
];

test("today's rooms and members read the same after the migration", async () => {
  assert.equal(await opens("den", "ada"), true);
  assert.equal(await opens("den", "bob"), true);
  assert.equal(await opens("den", "cyd"), false);
  assert.equal(await opens("hall", "cyd"), true);
  const { actor, target } = await facts("ada", "bob", "den");
  assert.deepEqual(JSON.parse(actor), {
    staff: null,
    suspended_until: null,
    suspended_rank: null,
    private: 1,
    owner: 1,
    member: 0,
    moderator: null,
    timed_out_until: null,
    timed_out_rank: null,
    shut_out: null,
    shut_out_rank: null,
  });
  assert.equal(JSON.parse(target).member, 1);
  assert.equal((await facts("ada", "nobody", "den")).target, null);
  assert.equal(JSON.parse((await facts("ada", "bob", null)).target).private, null);
});

test("a removal takes the room, its notices and typing, marks streams, and is recorded", async () => {
  await run(
    "INSERT INTO notifications (owner_id, kind, room_id, message_id, created_at) VALUES ('bob', 'mention', 'den', 1, 0)",
  );
  await run("INSERT INTO chat_typing VALUES ('den', 'bob', 0, 99)");
  const seen = await facts("ada", "bob", "den");
  const { done, results } = await act({
    actor: "ada",
    target: "bob",
    room: "den",
    seen,
    effects: remove("den", "bob"),
  });
  assert.equal(done, true);
  assert.equal(await opens("den", "bob"), false);
  assert.equal((await all("SELECT 1 FROM notifications WHERE owner_id = 'bob'")).length, 0);
  assert.equal((await all("SELECT 1 FROM chat_typing WHERE account_id = 'bob'")).length, 0);
  const marker = await first(
    "SELECT * FROM chat_messages WHERE room_id = 'den' ORDER BY revision DESC LIMIT 1",
  );
  assert.equal(marker.body, "standing");
  assert.equal(marker.created_at, 0);
  assert.equal(marker.deleted_at, 9);
  const entry = await first("SELECT * FROM chat_audit ORDER BY seq DESC LIMIT 1");
  assert.equal(entry.actor_name, "ada");
  assert.equal(entry.target_name, "bob");
  assert.equal(entry.room_name, "Den");
  assert.equal(entry.room_private, 1);
  const written = results.reduce((sum, { meta }) => sum + meta.rows_written, 0);
  assert.ok(written <= 20, `${written} rows written`);
  // Neither the password nor asking again lets them back in.
  assert.equal((await run(SQL.join, "den", "bob", 10)).meta.changes, 0);
  assert.equal(await opens("den", "bob"), false);
  await act({
    actor: "ada",
    target: "bob",
    room: "den",
    seen: await facts("ada", "bob", "den"),
    effects: [
      ["shut_out", "den", "bob", null, null],
      ["add_member", "den", "bob", 11],
    ],
  });
  assert.equal(await opens("den", "bob"), true);
});

test("a role, ban or owner that changed since the decision refuses all of the action", async () => {
  const changes = [
    "UPDATE chat_rooms SET owner_id = 'bob' WHERE id = 'hall'",
    "INSERT INTO chat_standings (room_id, account_id, moderator) VALUES ('hall', 'cyd', 1)",
    "INSERT INTO chat_standings (room_id, account_id, shut_out, shut_out_rank) VALUES ('hall', 'ada', 'banned', 4)",
    "UPDATE accounts SET staff_role = 'moderator' WHERE id = 'cyd'",
    "UPDATE accounts SET chat_suspended_until = 99, chat_suspended_rank = 3 WHERE id = 'ada'",
  ];
  for (const change of changes) {
    const seen = await facts("ada", "cyd", "hall");
    await run(change);
    const before = await all("SELECT * FROM chat_audit");
    const { done, results } = await act({
      actor: "ada",
      target: "cyd",
      room: "hall",
      seen,
      effects: remove("hall", "cyd"),
    });
    assert.equal(done, false, change);
    assert.ok(
      results.every(({ meta }) => meta.changes === 0),
      change,
    );
    assert.deepEqual(await all("SELECT * FROM chat_audit"), before);
    await run("DELETE FROM chat_standings");
    await run(
      "UPDATE accounts SET staff_role = NULL, chat_suspended_until = NULL, chat_suspended_rank = NULL",
    );
    await run("UPDATE chat_rooms SET owner_id = 'ada'");
  }
});

test("of two actions decided at once, the second lands on nothing", async () => {
  const seen = await facts("ada", "cyd", "hall");
  const order = { actor: "ada", target: "cyd", room: "hall", seen };
  const [one, two] = await Promise.all([
    act({ ...order, effects: remove("hall", "cyd") }),
    act({ ...order, effects: [["set_moderator", "hall", "cyd", 1]] }),
  ]);
  assert.equal([one, two].filter(({ done }) => done).length, 1);
});

test("a message is deleted only while it is the target's and there", async () => {
  const seen = await facts("ada", "bob", "hall");
  const order = { actor: "ada", target: "bob", room: "hall", seen, action: "delete_message" };
  const effects = [["delete_message", "hall", 2, 9]];
  assert.equal((await act({ ...order, message: 1, effects })).done, false);
  const cyd = await facts("ada", "cyd", "hall");
  assert.equal(
    (await act({ ...order, target: "cyd", seen: cyd, message: 2, effects })).done,
    false,
  );
  assert.equal((await act({ ...order, message: 2, effects })).done, true);
  assert.equal((await act({ ...order, message: 2, effects })).done, false);
  assert.equal((await first("SELECT body FROM chat_messages WHERE id = 2")).body, "");
});

test("a room changes hands whole, within how many its new owner may own", async () => {
  const seen = await facts("ada", "bob", "den");
  const order = { actor: "ada", target: "bob", room: "den", seen, action: "transfer" };
  const effects = [
    ["transfer", "den", "bob"],
    ["set_moderator", "den", "bob", 0],
    ["add_member", "den", "ada", 9],
  ];
  assert.equal((await act({ ...order, maxOwned: 0, effects })).done, false);
  assert.equal((await act({ ...order, maxOwned: 20, effects })).done, true);
  assert.equal((await first("SELECT owner_id FROM chat_rooms WHERE id = 'den'")).owner_id, "bob");
  assert.equal(await opens("den", "ada"), true);
});

test("the last admin cannot step down, even when two do at once", async () => {
  await run("UPDATE accounts SET staff_role = 'admin' WHERE id IN ('ada', 'bob')");
  const step = async (who) => {
    const seen = await facts(who, who, null);
    return () =>
      act({
        actor: who,
        target: who,
        room: null,
        seen,
        action: "set_role",
        lastAdmin: 1,
        effects: [["set_role", who, null]],
      });
  };
  const [ada, bob] = [await step("ada"), await step("bob")];
  const done = (await Promise.all([ada(), bob()])).filter((result) => result.done);
  assert.equal(done.length, 1);
  const [{ n }] = await all("SELECT COUNT(*) AS n FROM accounts WHERE staff_role = 'admin'");
  assert.equal(n, 1);
});

test("leaving keeps owners in, drops roles and puts a public room away", async () => {
  assert.equal((await run(SQL.left, "den", "ada", 9)).meta.changes, 0);
  assert.equal((await run(SQL.leave, "den", "ada")).meta.changes, 0);
  assert.equal((await run(SQL.left, "den", "cyd", 9)).meta.changes, 0);
  await run("INSERT INTO chat_standings (room_id, account_id, moderator) VALUES ('den', 'bob', 1)");
  assert.equal((await run(SQL.left, "den", "bob", 9)).meta.changes, 1);
  assert.equal((await run(SQL.leave, "den", "bob")).meta.changes, 1);
  assert.equal(await opens("den", "bob"), false);
  assert.equal((await first("SELECT moderator FROM chat_standings")).moderator, 0);
  assert.equal((await run(SQL.left, "hall", "cyd", 9)).meta.changes, 1);
  assert.equal((await first(SQL.accessible_room, "hall", "cyd")).left_at, 9);
});

test("suspension keeps people from joining", async () => {
  await run("UPDATE accounts SET chat_suspended_until = 99 WHERE id = 'cyd'");
  assert.equal((await run(SQL.join, "den", "cyd", 10)).meta.changes, 0);
  assert.equal((await run(SQL.join, "den", "cyd", 99)).meta.changes, 1);
});

test("the log is append-only and bounded by its retention", async () => {
  await act({ actor: "ada", target: "cyd", room: "hall", seen: await facts("ada", "cyd", "hall") });
  await assert.rejects(run("UPDATE chat_audit SET reason = 'x'"), /append-only/);
  await assert.rejects(run("DELETE FROM chat_audit"), /append-only/);
  const old = Date.now() - 366 * 24 * 60 * 60 * 1000;
  const seen = await facts("ada", "cyd", "hall");
  await act({ actor: "ada", target: "cyd", room: "hall", seen, at: old });
  const { meta } = await run("DELETE FROM chat_audit WHERE created_at < ?1", old + 1);
  assert.ok(meta.changes > 0);
  // It outlives the people and rooms it names.
  await run("INSERT INTO chat_rooms VALUES ('gone', 'Gone', 'gone', 'ada', NULL, 0)");
  const gone = await facts("ada", "cyd", "gone");
  await act({ actor: "ada", target: "cyd", room: "gone", seen: gone });
  await run("DELETE FROM chat_rooms WHERE id = 'gone'");
  assert.equal((await all(SQL.room_audit, "gone", 2 ** 40, 50)).length, 1);
});

test("the platform's log leaves private rooms out, and some things to admins", async () => {
  const order = { actor: "ada", target: "cyd" };
  await act({ ...order, room: "den", seen: await facts("ada", "cyd", "den"), action: "time_out" });
  await act({ ...order, room: null, seen: await facts("ada", "cyd", null), action: "set_role" });
  const log = async (admin) =>
    (await all(SQL.platform_audit, 2 ** 40, 500, admin)).map(
      (entry) => `${entry.action} ${entry.room_name}`,
    );
  assert.ok((await log(1)).includes("set_role null"));
  assert.ok(!(await log(0)).includes("set_role null"));
  assert.ok(![...(await log(1)), ...(await log(0))].some((entry) => entry.endsWith(" Den")));
});

test("opening a room and posting read a row or two more than before", async () => {
  const cost = async (...values) =>
    (await prepare(SQL.accessible_room, ...values).all()).meta.rows_read;
  assert.ok((await cost("hall", "cyd")) <= 1);
  assert.ok((await cost("den", "bob")) <= 2);
  await run(
    "INSERT INTO chat_standings (room_id, account_id, timed_out_until) VALUES ('hall', 'cyd', 99)",
  );
  assert.ok((await cost("hall", "cyd")) <= 2);
  const { meta } = await prepare(SQL.facts, "ada", "cyd", "hall").all();
  assert.ok(meta.rows_read <= 8, `${meta.rows_read} rows`);
});

test("the previous Worker runs on it, and lets nobody removed back into a private room", async () => {
  await act({
    actor: "ada",
    target: "bob",
    room: "den",
    seen: await facts("ada", "bob", "den"),
    effects: remove("den", "bob"),
  });
  // Its own statements, as they were before this migration.
  const opened = (room, viewer) =>
    first(
      "SELECT id, name, owner_id, password_digest FROM chat_rooms WHERE id = ?1 AND (password_digest IS NULL OR owner_id = ?2 OR EXISTS (SELECT 1 FROM chat_members WHERE chat_members.room_id = ?1 AND chat_members.account_id = ?2))",
      room,
      viewer,
    );
  assert.equal(await opened("den", "bob"), null);
  assert.notEqual(await opened("den", "ada"), null);
  await run(
    "INSERT INTO accounts (id, email, username, username_key, password_hash, created_at) SELECT 'eve', 'eve', 'eve', 'eve', NULL, 0",
  );
  await run(
    "INSERT INTO chat_rooms (id, name, name_key, owner_id, password_digest, created_at) SELECT 'new', 'New', 'new', 'eve', NULL, 0",
  );
  await run(
    "INSERT INTO chat_messages (room_id, author_id, body, reply_to, created_at, revision) SELECT 'new', 'eve', 'hi', NULL, 1, 1",
  );
  const changed = await all(
    "SELECT id, body FROM chat_messages WHERE room_id = 'den' AND deleted_at IS NULL",
  );
  assert.deepEqual(changed, [{ id: 1, body: "hello" }]);
  const { meta } = await run("DELETE FROM chat_rooms WHERE id = 'new' AND owner_id = 'eve'");
  assert.ok(meta.changes > 0);
});

test("the operator makes the first admin, recorded, and nothing typed reaches SQL", async () => {
  for (const statement of adminStatements("Dan").split("; ")) await run(statement);
  const dan = await first("SELECT staff_role FROM accounts WHERE id = 'dan'");
  assert.equal(dan.staff_role, "admin");
  const entry = await first("SELECT * FROM chat_audit ORDER BY seq DESC LIMIT 1");
  assert.equal(entry.authority, "operator");
  assert.equal(entry.target_id, "dan");
  const { seq } = entry;
  for (const statement of adminStatements("nobody_here").split("; ")) await run(statement);
  assert.equal((await first("SELECT MAX(seq) AS seq FROM chat_audit")).seq, seq);
  for (const statement of adminStatements("dan", true).split("; ")) await run(statement);
  assert.equal((await first("SELECT staff_role FROM accounts WHERE id = 'dan'")).staff_role, null);
  for (const name of [undefined, "", "a' OR '1'='1", "x; DROP TABLE accounts"])
    assert.throws(() => adminStatements(name), /username/);
});
