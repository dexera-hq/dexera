import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { z } from "zod";

import { root, stateDirectory } from "./environment";

const execFileAsync = promisify(execFile);

const d1ResultSchema = z.object({
  results: z.array(z.record(z.string(), z.json())).optional(),
  success: z.boolean(),
  error: z.string().optional(),
});

export function sql(value: string | number | null) {
  if (value === null) return "NULL";
  const stringValue = z.string().safeParse(value);
  if (!stringValue.success) return String(value);
  return `'${stringValue.data.replaceAll("'", "''")}'`;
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
  const batches = z.array(d1ResultSchema).parse(JSON.parse(stdout));
  const failed = batches.find((batch) => !batch.success);
  if (failed) throw new Error(failed.error ?? "Local D1 command failed");
  return batches.flatMap((batch) => batch.results ?? []);
}
