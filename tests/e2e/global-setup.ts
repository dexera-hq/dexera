import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { type FullConfig, request } from "@playwright/test";
import { adminState, passwordlessFile, signUp } from "./fixtures";

/**
 * Builds the portfolio calculator once, before the workers start, and tells them where it is. A
 * worker that ran Cargo itself would wait, its whole process blocked, on locks that any other
 * Cargo in this worktree or on this machine holds: a test that freezes past its own timeout.
 */
export default async function globalSetup(config: FullConfig) {
  const { stdout } = await promisify(execFile)(
    "cargo",
    "build --locked -p dexera-api --example portfolio_fixture --message-format=json".split(" "),
    { cwd: `${import.meta.dirname}/../..`, maxBuffer: 64 * 1024 * 1024 },
  );
  const built = stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .find((message) => message.executable && message.target?.name === "portfolio_fixture");
  if (!built) throw new Error("Cargo did not report where it built portfolio_fixture.");
  process.env.DEXERA_PORTFOLIO_FIXTURE = built.executable;
  const baseURL = config.projects[0]?.use.baseURL;
  await makeAdmin(baseURL);
  for (const project of config.projects) await makePasswordless(baseURL, project.name);
}

/** Runs one constant statement on the database the Worker uses, as the operator's scripts do. */
async function execute(statement: string) {
  await promisify(execFile)(
    "pnpm",
    [
      "exec",
      "wrangler",
      "d1",
      "execute",
      "DB",
      "--local",
      "--persist-to",
      d1State(),
      "--command",
      statement,
    ],
    { cwd: `${import.meta.dirname}/../../apps/api` },
  );
}

const d1State = () => resolve(process.env.DEXERA_ARTIFACT_DIR ?? "", "d1");

/**
 * An account without a password, as those made while passwords were off are (ADR 0024): sign up
 * can no longer make one, so its hash is removed directly. One per project, as setting the first
 * password uses it up. Made before the workers start, so nothing else holds the database.
 */
async function makePasswordless(baseURL: string | undefined, project: string) {
  const context = await request.newContext({ baseURL: baseURL ?? "" });
  const account = await signUp(context, baseURL, "nopass");
  // The username comes from `newAccount`: letters, digits and underscores only.
  if (!/^\w{3,20}$/.test(account.username)) throw new Error("Unexpected username");
  await execute(
    `UPDATE accounts SET password_hash = NULL WHERE username_key = '${account.username.toLowerCase()}'`,
  );
  writeFileSync(passwordlessFile(project), JSON.stringify(account));
  await context.dispose();
}

/**
 * Makes one admin as the operator does, before any test: the command opens the database the Worker
 * is using, and at the same time as tests either could find it locked.
 */
async function makeAdmin(baseURL: string | undefined) {
  const context = await request.newContext({ baseURL: baseURL ?? "" });
  const { username } = await signUp(context, baseURL, "admin");
  await promisify(execFile)("node", ["scripts/admin.mjs", username], {
    cwd: `${import.meta.dirname}/../..`,
    env: { ...process.env, DEXERA_D1_STATE: d1State() },
  });
  await context.storageState({ path: adminState() });
  await context.dispose();
}
