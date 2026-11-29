import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  classify,
  markerName,
  pushScope,
  reusable,
  VERIFYING_JOBS,
} from "../../scripts/ci-scope.mjs";

const workflow = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
const job = (name) =>
  new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z]+:\\n|$)`).exec(workflow)[1];

test("only documentation changes take the documentation scope", () => {
  assert.equal(classify(["docs/engineering/workflow.md", "README.md"]), "docs");
  assert.equal(classify(["docs/decisions/diagram.svg"]), "docs");
  assert.equal(classify(["docs/index.md", "apps/web/app/page.tsx"]), "full");
  assert.equal(classify(["scripts/ci-scope.mjs"]), "full");
  assert.equal(classify([]), "full", "An empty or unknown diff runs everything");
});

test("pushes that change CI, toolchains or locks never reuse a pull request's result", () => {
  assert.equal(reusable(["apps/api/src/lib.rs", "docs/index.md"]), true);
  for (const file of [
    ".github/workflows/ci.yml",
    ".github/actions/setup/action.yml",
    "Cargo.lock",
    "pnpm-lock.yaml",
    "rust-toolchain.toml",
    ".node-version",
  ]) {
    assert.equal(reusable(["apps/web/app/page.tsx", file]), false, file);
  }
});

const push = (files, passed, markers) =>
  pushScope(files, {
    passed: async () => passed,
    marked: async (name) => markers.includes(name),
  });

test("a push after one that did not pass on main verifies everything", async () => {
  const docs = ["docs/index.md"];
  const code = ["apps/web/app/page.tsx"];
  assert.equal(await push(docs, false, ["docs"]), "full", "docs alone cannot vouch for the base");
  assert.equal(await push(code, false, VERIFYING_JOBS.full), "full");
  assert.equal(await push(docs, true, []), "docs");
  assert.equal(await push(docs, true, ["docs"]), "reused");
  assert.equal(await push(code, true, VERIFYING_JOBS.full), "reused");
});

test("a push reuses a tree only when every job verified it", async () => {
  const code = ["apps/web/app/page.tsx"];
  for (const missing of VERIFYING_JOBS.full) {
    const markers = VERIFYING_JOBS.full.filter((name) => name !== missing);
    assert.equal(await push(code, true, markers), "full", missing);
  }
  assert.equal(await push(code, true, ["docs"]), "full", "documentation checks prove no code");
});

// The pushes to `main` from #173 to #184: their CI, toolchain and lock files with another changed
// file, whether a pull request had left every marker for that exact tree before the push, and the
// scope it took. #184's run never started: its scope is what it would have taken.
const REPLAYED = [
  ["86533d3 #173", [".github/workflows/ci.yml", ".github/actions/setup/action.yml"], true, "full"],
  ["0f79464 #176", ["apps/api/src/config.rs"], true, "reused"],
  ["2d7c8d2 #174", ["Cargo.lock"], false, "full"],
  ["82706cf #175", ["apps/web/package.json", "pnpm-lock.yaml"], false, "full"],
  ["6a255fa #177", ["apps/api/tests/write_budget.rs"], true, "reused"],
  ["417cc76 #178", ["apps/api/examples/portfolio_fixture.rs"], true, "reused"],
  ["b389781 #180", ["apps/api/src/mock/chat/mod.rs"], true, "reused"],
  ["66cb775 #182", ["apps/api/src/auth/mod.rs"], true, "reused"],
  ["cffae43 #183", ["apps/web/package.json", "pnpm-lock.yaml"], true, "full"],
  ["0ca78fb #181", ["apps/api/src/auth/credentials.rs"], true, "reused"],
  ["06efce4 #184", ["Cargo.lock"], true, "full"],
];

test("real pushes to main since #173 keep the scope they had", async () => {
  for (const [name, files, verified, expected] of REPLAYED) {
    assert.equal(await push(files, true, verified ? VERIFYING_JOBS.full : []), expected, name);
  }
  // Whatever follows #184, whose run did not pass, cannot lean on it.
  assert.equal(await push(["docs/index.md"], false, ["docs"]), "full");
});

test("the script runs everything unless a diff or a decision says otherwise", () => {
  const root = mkdtempSync(join(tmpdir(), "dexera-ci-scope-"));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  const commit = (file) => {
    writeFileSync(join(root, file), file);
    git("add", ".");
    git("commit", "-m", file);
    return git("rev-parse", "HEAD");
  };
  const script = fileURLToPath(new URL("../../scripts/ci-scope.mjs", import.meta.url));
  const run = (env) => {
    const output = execFileSync(process.execPath, [script], {
      cwd: root,
      encoding: "utf8",
      // No reachable API, as in a job without a token.
      env: { PATH: process.env.PATH, GITHUB_API_URL: "http://127.0.0.1:1", ...env },
    });
    return /^scope=(.*)$/m.exec(output)[1];
  };
  try {
    git("init", "-q");
    commit("a.ts");
    assert.equal(run({ EVENT_NAME: "pull_request" }), "full", "no parent to compare with");
    const before = commit("b.md");
    assert.equal(run({ EVENT_NAME: "pull_request" }), "docs");
    commit("c.ts");
    assert.equal(run({ EVENT_NAME: "pull_request" }), "full");
    commit("d.md");
    assert.equal(run({ EVENT_NAME: "push", BEFORE_SHA: before }), "full", "API unreachable");
    assert.equal(run({ EVENT_NAME: "push", BEFORE_SHA: "0".repeat(40) }), "full");
    assert.equal(run({ EVENT_NAME: "workflow_dispatch" }), "full");
    assert.equal(run({ EVENT_NAME: "merge_group" }), "full");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the workflow uploads every marker the scope job requires", () => {
  const shards = /shard: \[([\d, ]+)\]/
    .exec(workflow)[1]
    .split(",")
    .map((s) => s.trim());
  const uploaded = new Set([
    ...[
      ...workflow.matchAll(/name: verified-\$\{\{ needs\.scope\.outputs\.tree \}\}-([a-z]+)\n/g),
    ].map((match) => match[1]),
    ...(job("smoke").includes("-smoke-${{ matrix.shard }}")
      ? shards.map((shard) => `smoke-${shard}`)
      : []),
  ]);
  for (const name of Object.values(VERIFYING_JOBS).flat()) {
    assert.ok(uploaded.has(name), `ci.yml uploads no marker for ${name}`);
  }
  assert.deepEqual(
    VERIFYING_JOBS.full.filter((name) => name.startsWith("smoke-")),
    shards.map((shard) => `smoke-${shard}`),
  );
  assert.equal(markerName("abc", "check"), "verified-abc-check");
});

// A skipped job counts as a pass, so `verify` runs its own script against every outcome.
test("verify passes only when every job its scope calls for succeeded", () => {
  const block = job("verify");
  assert.match(block, /\n? {4}if: always\(\)\n/);
  const needs = /needs: \[(.*)\]/.exec(block)[1].split(", ");
  assert.deepEqual(
    [...needs].sort(),
    [...workflow.slice(workflow.indexOf("\njobs:")).matchAll(/\n {2}([a-z]+):\n/g)]
      .map((match) => match[1])
      .filter((name) => name !== "verify" && name !== "jobs")
      .sort(),
    "verify watches every job",
  );
  for (const name of needs)
    assert.ok(block.includes(`${name}=\${{ needs.${name}.result }}`), `verify reads ${name}`);
  const script = block.slice(block.indexOf("run: |\n") + "run: |\n".length);
  const passes = (scope, results) =>
    spawnSync("bash", ["-e", "-c", script], {
      env: {
        PATH: process.env.PATH,
        SCOPE: scope,
        RESULTS: needs.map((name) => `${name}=${results[name]}`).join(" "),
      },
    }).status === 0;
  const runs = {
    full: ["scope", "check", "rust", "bundles", "smoke"],
    docs: ["scope", "docs"],
    reused: ["scope"],
  };
  for (const [scope, required] of Object.entries(runs)) {
    const results = Object.fromEntries(
      needs.map((name) => [name, required.includes(name) ? "success" : "skipped"]),
    );
    assert.ok(passes(scope, results), scope);
    for (const name of required)
      for (const result of ["failure", "cancelled", "skipped", ""])
        assert.ok(!passes(scope, { ...results, [name]: result }), `${scope}: ${name} ${result}`);
    assert.ok(!passes("", results), "no scope");
    assert.ok(!passes("draft", results), "an unknown scope");
  }
});

test("every verifying job runs its command, in full", () => {
  const commands = {
    check: ["run: pnpm check:web\n"],
    rust: ["run: pnpm check:rust\n"],
    bundles: ["run: pnpm check:bundles\n"],
    smoke: ["run: pnpm build:smoke\n", "run: pnpm smoke --shard="],
  };
  for (const [name, steps] of Object.entries(commands)) {
    assert.match(job(name), / {4}if: needs\.scope\.outputs\.scope == 'full'\n/, name);
    for (const step of steps) {
      const block = job(name)
        .split("      - ")
        .find((text) => text.includes(step));
      assert.ok(block, `${name} runs ${step}`);
      assert.doesNotMatch(block, /if:/, step);
    }
  }
  assert.doesNotMatch(workflow, /continue-on-error/);
  // Splitting `pnpm check` over jobs must not drop a part of it.
  const { scripts } = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );
  assert.equal(scripts.check, "pnpm check:web && pnpm check:rust");
  for (const part of [
    "format:check:web",
    "check:architecture",
    "check:docs",
    "typecheck",
    "test:harness",
    "test:client",
    "test:web",
  ])
    assert.ok(scripts["check:web"].split(" && ").includes(`pnpm ${part}`), part);
  for (const part of ["format:check:rust", "contracts:check", "lint:rust", "test:rust"])
    assert.ok(scripts["check:rust"].split(" && ").includes(`pnpm ${part}`), part);
});

test("strangers' code gets no secret, no write access and no token", () => {
  assert.match(workflow, /\npermissions:\n  contents: read\n\n/);
  const code = workflow.replace(/^ *#.*$/gm, "");
  assert.doesNotMatch(code, /: write|secrets\.|pull_request_target|self-hosted/);
  const checkouts = workflow.split("uses: actions/checkout@").length - 1;
  assert.equal(workflow.split("persist-credentials: false").length - 1, checkouts);
  assert.match(job("scope"), /GITHUB_TOKEN: \$\{\{ github\.event_name == 'push' && /);
  for (const name of ["check", "rust", "bundles", "smoke", "docs"])
    assert.doesNotMatch(job(name), /permissions:|GITHUB_TOKEN|github\.token/, name);
  for (const [, value] of workflow.matchAll(/save-cache: (.*)\n/g))
    assert.match(value, /^\$\{\{ github\.ref == 'refs\/heads\/main'/);
});
