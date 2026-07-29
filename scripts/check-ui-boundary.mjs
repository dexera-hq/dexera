import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const webRoot = path.resolve("apps/web");
const allowedRoot = path.join(webRoot, "components", "ui");
const violations = [];

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await walk(absolute);
      continue;
    }
    if (!/\.[cm]?[jt]sx?$/.test(entry.name) || absolute.startsWith(allowedRoot)) {
      continue;
    }
    const source = await readFile(absolute, "utf8");
    if (/from\s+["']@base-ui\/react(?:\/[^"']*)?["']/.test(source)) {
      violations.push(path.relative(process.cwd(), absolute));
    }
  }
}

await walk(webRoot);
if (violations.length > 0) {
  console.error(
    `Direct Base UI imports are restricted to apps/web/components/ui:\n${violations.join("\n")}`,
  );
  process.exitCode = 1;
} else {
  console.log("UI primitive boundary is intact.");
}
