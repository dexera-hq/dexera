import { execFile } from "node:child_process";
import { promisify } from "node:util";

/**
 * Builds the portfolio calculator once, before the workers start, and tells them where it is. A
 * worker that ran Cargo itself would wait, its whole process blocked, on locks that any other
 * Cargo in this worktree or on this machine holds: a test that freezes past its own timeout.
 */
export default async function globalSetup() {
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
}
