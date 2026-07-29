import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const persistence = await mkdtemp(path.join(tmpdir(), "dexera-d1-validation-"));
const args = [
  "--filter",
  "@dexera/worker",
  "exec",
  "wrangler",
  "d1",
  "execute",
  "DB",
  "--local",
  "--persist-to",
  persistence,
  "--config",
  "../../wrangler/wrangler.jsonc",
  "--file",
  "../../migrations/d1/0001_foundation.sql",
];

try {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const result = spawnSync("pnpm", args, { stdio: "inherit" });
    if (result.status !== 0) {
      throw new Error(`D1 migration validation attempt ${attempt} failed`);
    }
  }
  console.log("Baseline D1 migration applies cleanly and repeatably.");
} finally {
  await rm(persistence, { recursive: true, force: true });
}
