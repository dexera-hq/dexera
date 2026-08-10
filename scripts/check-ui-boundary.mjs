import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const webRoot = path.resolve("apps/web");
const allowedRoot = path.join(webRoot, "components", "ui");
const componentsRoot = path.join(webRoot, "components");
const violations = [];

for (const entry of await readdir(componentsRoot, { withFileTypes: true })) {
  if (entry.isDirectory() && !["ui", "patterns"].includes(entry.name)) {
    violations.push(
      `${path.relative(process.cwd(), path.join(componentsRoot, entry.name))}: shared components must live in components/ui or components/patterns`,
    );
  }
  if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name)) {
    violations.push(
      `${path.relative(process.cwd(), path.join(componentsRoot, entry.name))}: root-level shared components are not allowed`,
    );
  }
}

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
      violations.push(`${path.relative(process.cwd(), absolute)}: direct Base UI import`);
    }
  }
}

await walk(webRoot);
if (violations.length > 0) {
  console.error(`Dexera UI boundary violations:\n${violations.join("\n")}`);
  process.exitCode = 1;
} else {
  console.log("UI primitive boundary is intact.");
}
