import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { enforceBudgets } from "./asset-budgets.mjs";
import { createAssetReport } from "./asset-report.mjs";

export async function checkAssets(
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
) {
  const distDirectory = path.join(root, "dist");
  const manifest = JSON.parse(
    await readFile(path.join(distDirectory, ".vite", "manifest.json"), "utf8"),
  );
  const configuration = JSON.parse(await readFile(path.join(root, "asset-budgets.json"), "utf8"));
  const report = await createAssetReport({ distDirectory, manifest });
  enforceBudgets(report, configuration);
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  await writeFile(path.join(distDirectory, "asset-report.json"), serialized);
  process.stdout.write(`Production asset report\n${serialized}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  checkAssets().catch((error) => {
    console.error(error instanceof Error ? error.message : "Asset report failed");
    process.exitCode = 1;
  });
}
