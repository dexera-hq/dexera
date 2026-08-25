import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { COVERAGE_SUITES, coverageMarkdown, coverageSummary } from "./summarize-coverage.mjs";

const temporaryDirectories = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

function report(pct = 87.5) {
  const metric = { total: 8, covered: 7, skipped: 0, pct };
  return { total: { lines: metric, functions: metric, branches: metric, statements: metric } };
}

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "dexera-coverage-"));
  temporaryDirectories.push(root);
  for (const suite of COVERAGE_SUITES) {
    const directory = path.join(root, "coverage", suite);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "coverage-summary.json"), JSON.stringify(report()));
  }
  return root;
}

describe("coverage summary", () => {
  it("emits only deterministic aggregate percentages", async () => {
    const rows = await coverageSummary(await fixture());

    assert.deepEqual(
      rows.map(({ suite }) => suite),
      COVERAGE_SUITES,
    );
    assert.match(coverageMarkdown(rows), /\| web \| 87\.50% \| 87\.50%/u);
    assert.doesNotMatch(coverageMarkdown(rows), /src\//u);
  });

  it("fails closed for missing or malformed summaries", async () => {
    const root = await fixture();
    await writeFile(path.join(root, "coverage", "web", "coverage-summary.json"), "{}");

    await assert.rejects(coverageSummary(root), /invalid totals: web/u);
    await rm(path.join(root, "coverage", "web"), { recursive: true });
    await assert.rejects(coverageSummary(root), /missing or malformed: web/u);
  });
});
