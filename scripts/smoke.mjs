import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { takeTurn, watchParent } from "./runtime.mjs";

// Browser suites of several worktrees at once time each other out: 4 to 6 of 10 cores each. They
// take turns on this port, above the inspectors' range (scripts/runtime.mjs).
const TURN_PORT = 19999;

const root = fileURLToPath(new URL("../", import.meta.url));
if (!existsSync(new URL("../apps/web/.next/BUILD_ID", import.meta.url))) {
  console.error("Production build missing. Run pnpm build before pnpm smoke.");
  process.exitCode = 1;
} else {
  if (!process.env.CI)
    await takeTurn(TURN_PORT, {
      onWait: () =>
        console.log("Another worktree is running its browser tests; waiting for it to finish."),
    });
  const child = spawn("pnpm", ["exec", "playwright", "test", ...process.argv.slice(2)], {
    cwd: root,
    stdio: "inherit",
  });
  const onInterrupt = () => child.kill("SIGINT");
  const onTerminate = () => child.kill("SIGTERM");
  process.once("SIGINT", onInterrupt);
  process.once("SIGTERM", onTerminate);
  watchParent(onTerminate);
  child.once("error", (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    process.removeListener("SIGINT", onInterrupt);
    process.removeListener("SIGTERM", onTerminate);
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}
