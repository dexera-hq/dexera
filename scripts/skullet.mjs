// Rebuilds vendor/skullet from its upstream commit (ADR 0012). Without arguments it compares the
// result with the checked-in files; `--write` replaces them. Runs upstream's build, with the
// lockfile frozen, no install scripts and none of this shell's environment. Needs network.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = "https://github.com/lochie/skullet";
const COMMIT = "8b17ed7dab74ab1ca388d61c2f146da8f2a4b4cb";
/** Upstream's `packageManager`. */
const PNPM = "pnpm@9.10.0";
const VENDOR = fileURLToPath(new URL("../vendor/skullet/", import.meta.url));
/** Written here rather than upstream: the manifest, the provenance note and the sums. */
const OURS = ["package.json", "README.md", "SHA256SUMS"];

const isBuilt = (file) => /^(index|index-\w+)\.(mjs|d\.mts)$/.test(file);

/** The built files Dexera needs (the core and the React entry, as ES modules) and the license. */
function builtFiles(dist) {
  const inside = (directory) => readdirSync(join(dist, directory)).filter(isBuilt);
  return [...inside("."), ...inside("react").map((file) => `react/${file}`)].sort();
}

export function vendoredFiles(directory = VENDOR) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(resolve(directory).length + 1))
    .filter((file) => !file.startsWith("node_modules/"))
    .filter((file) => !OURS.includes(file))
    .sort();
}

export function sums(directory = VENDOR) {
  return vendoredFiles(directory)
    .map((file) => {
      const hash = createHash("sha256").update(readFileSync(join(directory, file)));
      return `${hash.digest("hex")}  ${file}\n`;
    })
    .join("");
}

function rebuild(target) {
  const checkout = mkdtempSync(join(tmpdir(), "skullet-"));
  try {
    const env = { PATH: process.env.PATH, HOME: checkout, CI: "1" };
    const run = (cwd, command, ...args) =>
      execFileSync(command, args, { cwd, env, stdio: ["ignore", "ignore", "inherit"] });
    const source = join(checkout, "source");
    run(checkout, "git", "clone", "--quiet", REPOSITORY, source);
    run(source, "git", "checkout", "--quiet", COMMIT);
    const pnpm = ["--yes", PNPM];
    run(
      source,
      "npx",
      ...pnpm,
      "install",
      "--frozen-lockfile",
      "--ignore-scripts",
      "--filter",
      "skullet...",
    );
    const project = join(source, "packages/skullet");
    run(project, "npx", ...pnpm, "build");
    const dist = join(project, "dist");
    for (const file of builtFiles(dist)) cpSync(join(dist, file), join(target, file));
    cpSync(join(source, "LICENSE"), join(target, "LICENSE"));
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--write")) {
    for (const file of vendoredFiles()) rmSync(join(VENDOR, file));
    rebuild(VENDOR);
    writeFileSync(join(VENDOR, "SHA256SUMS"), sums());
    console.log(sums());
  } else {
    const fresh = mkdtempSync(join(tmpdir(), "skullet-built-"));
    try {
      rebuild(fresh);
      if (sums(fresh) !== sums()) {
        console.error(`vendor/skullet differs from a rebuild of ${COMMIT}.`);
        process.exitCode = 1;
      } else console.log(`vendor/skullet matches a rebuild of ${COMMIT}.`);
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  }
}
