import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { root, stateDirectory } from "./environment";

const execFileAsync = promisify(execFile);

type D1Result = { results?: Array<Record<string, unknown>>; success: boolean; error?: string };

export function sql(value: string | number | null) {
  if (value === null) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

export async function executeD1(command: string) {
  const { stdout } = await execFileAsync(
    "pnpm",
    [
      "--filter",
      "@dexera/api",
      "exec",
      "wrangler",
      "d1",
      "execute",
      "DB",
      "--local",
      "--persist-to",
      stateDirectory,
      "--command",
      command,
      "--json",
    ],
    { cwd: root, maxBuffer: 4 * 1024 * 1024 },
  );
  const batches = JSON.parse(stdout) as D1Result[];
  const failed = batches.find((batch) => !batch.success);
  if (failed) throw new Error(failed.error ?? "Local D1 command failed");
  return batches.flatMap((batch) => batch.results ?? []);
}
