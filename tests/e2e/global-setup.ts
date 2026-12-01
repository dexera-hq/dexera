import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { type FullConfig, request } from "@playwright/test";
import { adminState, signUp } from "./fixtures";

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
  await makeAdmin(config.projects[0]?.use.baseURL);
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
    env: { ...process.env, DEXERA_D1_STATE: resolve(process.env.DEXERA_ARTIFACT_DIR ?? "", "d1") },
  });
  await context.storageState({ path: adminState() });
  await context.dispose();
}
