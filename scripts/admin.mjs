import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { API_DIRECTORY } from "./cloudflare.mjs";

/** Where `pnpm dev` keeps the local database, unless told otherwise. */
const D1_STATE = process.env.DEXERA_D1_STATE ?? resolve(API_DIRECTORY, ".wrangler/state");
const USERNAME = /^[A-Za-z0-9_]{3,20}$/;

/**
 * Makes the account with this username an admin (or a member again), recorded as the operator's, in
 * the same batch: each statement changes nothing when there is no such account. The username is
 * checked and the rest is constant, so nothing typed reaches SQL.
 */
export function adminStatements(username, revoke = false, id = randomUUID(), now = Date.now()) {
  if (!USERNAME.test(username ?? ""))
    throw new Error("Give a username: 3 to 20 letters, digits or underscores.");
  const key = username.toLowerCase();
  const role = revoke ? "member" : "admin";
  return [
    `INSERT INTO chat_audit (id, action, authority, target_id, target_name, detail, created_at) SELECT '${id}', 'set_role', 'operator', id, username, '${role}', ${now} FROM accounts WHERE username_key = '${key}'`,
    `UPDATE accounts SET staff_role = ${revoke ? "NULL" : "'admin'"} WHERE username_key = '${key}'`,
    `SELECT username, COALESCE(staff_role, 'member') AS role FROM accounts WHERE username_key = '${key}'`,
  ].join("; ");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((arg) => arg.startsWith("--")));
  const [username, ...rest] = args.filter((arg) => !arg.startsWith("--"));
  const unknown = [...flags].filter((flag) => !["--remote", "--revoke"].includes(flag));
  let command;
  try {
    if (rest.length || unknown.length)
      throw new Error("Usage: pnpm admin:grant <username> [--revoke] [--remote]");
    command = adminStatements(username, flags.has("--revoke"));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  const { status } = spawnSync(
    "pnpm",
    [
      "exec",
      "wrangler",
      "d1",
      "execute",
      "DB",
      ...(flags.has("--remote") ? ["--remote"] : ["--local", "--persist-to", D1_STATE]),
      "--command",
      command,
    ],
    { cwd: API_DIRECTORY, stdio: "inherit" },
  );
  process.exitCode = status ?? 1;
}
