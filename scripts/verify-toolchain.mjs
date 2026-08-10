import { access, readFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (file) => readFile(path.join(root, file), "utf8");
const readJson = async (file) => JSON.parse(await read(file));

function assertEqual(label, actual, expected) {
  if (actual !== expected) {
    throw new Error(`${label} must be ${expected}; found ${String(actual)}`);
  }
}

function assertContains(label, source, expected) {
  if (!source.includes(expected)) {
    throw new Error(`${label} must contain ${expected}`);
  }
}

const [policy, rootPackage, webPackage, workerPackage, rustToolchain, cargo, workflow, workspace] =
  await Promise.all([
    readJson("toolchain-policy.json"),
    readJson("package.json"),
    readJson("apps/web/package.json"),
    readJson("workers/app/package.json"),
    read("rust-toolchain.toml"),
    read("Cargo.toml"),
    read(".github/workflows/foundation.yml"),
    read("pnpm-workspace.yaml"),
  ]);

assertEqual("toolchain update mode", policy.updateMode, "manual");
assertEqual("Node runtime", process.versions.node, policy.tools.node.version);
assertEqual("packageManager", rootPackage.packageManager, `pnpm@${policy.tools.pnpm.version}`);
assertEqual("Node engine", rootPackage.engines.node, policy.tools.node.version);
assertEqual(".node-version", (await read(".node-version")).trim(), policy.tools.node.version);
assertEqual(".nvmrc", (await read(".nvmrc")).trim(), policy.tools.node.version);

const packageVersions = new Map([
  ["Next.js", [webPackage.dependencies.next, policy.tools.next.version]],
  ["Base UI", [webPackage.dependencies["@base-ui/react"], policy.tools["base-ui"].version]],
  ["Tailwind CSS", [webPackage.devDependencies.tailwindcss, policy.tools.tailwindcss.version]],
  [
    "TanStack Table",
    [webPackage.dependencies["@tanstack/react-table"], policy.tools["tanstack-table"].version],
  ],
  ["shadcn CLI", [webPackage.devDependencies.shadcn, policy.tools.shadcn.version]],
  ["Motion", [webPackage.dependencies.motion, policy.tools.motion.version]],
  ["Playwright", [webPackage.devDependencies["@playwright/test"], policy.tools.playwright.version]],
  [
    "Node types (web)",
    [webPackage.devDependencies["@types/node"], policy.tools["node-types"].version],
  ],
  [
    "Node types (Worker)",
    [workerPackage.devDependencies["@types/node"], policy.tools["node-types"].version],
  ],
  ["ESLint", [rootPackage.devDependencies.eslint, policy.tools.eslint.version]],
  ["TypeScript (root)", [rootPackage.devDependencies.typescript, policy.tools.typescript.version]],
  ["TypeScript (web)", [webPackage.devDependencies.typescript, policy.tools.typescript.version]],
  [
    "TypeScript (Worker)",
    [workerPackage.devDependencies.typescript, policy.tools.typescript.version],
  ],
  [
    "typescript-eslint",
    [rootPackage.devDependencies["typescript-eslint"], policy.tools["typescript-eslint"].version],
  ],
  ["Prettier", [rootPackage.devDependencies.prettier, policy.tools.prettier.version]],
  [
    "markdownlint-cli2",
    [rootPackage.devDependencies["markdownlint-cli2"], policy.tools["markdownlint-cli2"].version],
  ],
  ["Turborepo", [rootPackage.devDependencies.turbo, policy.tools.turbo.version]],
  ["Vitest (web)", [webPackage.devDependencies.vitest, policy.tools.vitest.version]],
  ["Vitest (Worker)", [workerPackage.devDependencies.vitest, policy.tools.vitest.version]],
  ["Wrangler", [workerPackage.devDependencies.wrangler, policy.tools.wrangler.version]],
]);

for (const [label, [actual, expected]] of packageVersions) {
  assertEqual(label, actual, expected);
}

assertEqual(
  "Next ESLint plugin",
  rootPackage.devDependencies["@next/eslint-plugin-next"],
  policy.tools.next.version,
);
assertContains("Rust toolchain", rustToolchain, `channel = "${policy.tools.rust.version}"`);
assertContains(
  "Cargo MSRV",
  cargo,
  `rust-version = "${policy.tools.rust.version.split(".").slice(0, 2).join(".")}"`,
);

for (const script of [
  "format",
  "format:check",
  "lint:rust",
  "test:rust",
  "rust:wasm",
  "rust:wasm:test",
]) {
  assertContains(
    `package script ${script}`,
    rootPackage.scripts[script],
    `rustup run ${policy.tools.rust.version}`,
  );
}

for (const manifest of [rootPackage, webPackage, workerPackage]) {
  for (const section of ["dependencies", "devDependencies"]) {
    for (const [name, version] of Object.entries(manifest[section] ?? {})) {
      if (version.startsWith("workspace:")) {
        continue;
      }
      if (!/^\d+(?:\.\d+){2,3}(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
        throw new Error(
          `${manifest.name} ${section}.${name} must use an exact version; found ${version}`,
        );
      }
    }
  }
}

for (const [name, version] of Object.entries(policy.securityOverrides)) {
  assertContains(`${name} security override`, workspace, `${name}: ${version}`);
}

assertContains("CI Node pin", workflow, `node-version: ${policy.tools.node.version}`);
assertContains("CI Rust pin", workflow, `toolchain: ${policy.tools.rust.version}`);
assertContains(
  "CI wasm-pack pin",
  workflow,
  `cargo install wasm-pack --version ${policy.tools["wasm-pack"].version} --locked`,
);

for (const [action, selection] of Object.entries(policy.githubActions)) {
  assertContains(
    `GitHub Action ${action}`,
    workflow,
    `uses: ${action}@${selection.commit} # ${selection.release}`,
  );
}

try {
  await access(path.join(root, ".github/dependabot.yml"));
  throw new Error("Scheduled Dependabot updates must remain disabled for the manual baseline");
} catch (error) {
  if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") {
    throw error;
  }
}

console.log(`Toolchain policy is internally consistent (frozen ${policy.frozenAt}).`);
