import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classify, markerName, reusable, VERIFYING_JOBS } from "../../scripts/ci-scope.mjs";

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

test("the workflow uploads every marker the scope job requires", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const shards = /shard: \[([\d, ]+)\]/
    .exec(workflow)[1]
    .split(",")
    .map((s) => s.trim());
  const uploaded = new Set([
    ...[
      ...workflow.matchAll(/name: verified-\$\{\{ needs\.scope\.outputs\.tree \}\}-([a-z]+)\n/g),
    ].map((match) => match[1]),
    ...shards.map((shard) => `smoke-${shard}`),
  ]);
  for (const job of Object.values(VERIFYING_JOBS).flat()) {
    assert.ok(uploaded.has(job), `ci.yml uploads no marker for ${job}`);
  }
  assert.deepEqual(
    VERIFYING_JOBS.full.filter((job) => job.startsWith("smoke-")),
    shards.map((shard) => `smoke-${shard}`),
  );
  assert.equal(markerName("abc", "check"), "verified-abc-check");
});
