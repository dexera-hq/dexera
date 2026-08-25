import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const COVERAGE_SUITES = ["api", "contracts", "localization", "web"];
const METRICS = ["lines", "functions", "branches", "statements"];

function validMetric(value) {
  return (
    value &&
    Number.isInteger(value.total) &&
    Number.isInteger(value.covered) &&
    value.total >= 0 &&
    value.covered >= 0 &&
    value.covered <= value.total &&
    typeof value.pct === "number" &&
    Number.isFinite(value.pct) &&
    value.pct >= 0 &&
    value.pct <= 100
  );
}

export async function coverageSummary(root = process.cwd()) {
  const rows = [];
  for (const suite of COVERAGE_SUITES) {
    const reportPath = path.join(root, "coverage", suite, "coverage-summary.json");
    let report;
    try {
      report = JSON.parse(await readFile(reportPath, "utf8"));
    } catch {
      throw new Error(`Coverage summary is missing or malformed: ${suite}`);
    }
    if (!report?.total || METRICS.some((metric) => !validMetric(report.total[metric]))) {
      throw new Error(`Coverage summary has invalid totals: ${suite}`);
    }
    rows.push({
      suite,
      ...Object.fromEntries(METRICS.map((metric) => [metric, report.total[metric].pct])),
    });
  }
  return rows;
}

export function coverageMarkdown(rows) {
  const header = "| Suite | Lines | Functions | Branches | Statements |";
  const separator = "| --- | ---: | ---: | ---: | ---: |";
  const body = rows.map(
    ({ suite, lines, functions, branches, statements }) =>
      `| ${suite} | ${lines.toFixed(2)}% | ${functions.toFixed(2)}% | ${branches.toFixed(2)}% | ${statements.toFixed(2)}% |`,
  );
  return ["## Coverage", "", header, separator, ...body, ""].join("\n");
}

export async function summarizeCoverage({ root = process.cwd(), outputPath } = {}) {
  const markdown = coverageMarkdown(await coverageSummary(root));
  process.stdout.write(markdown);
  if (outputPath) await appendFile(outputPath, markdown);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  summarizeCoverage({ outputPath: process.env.GITHUB_STEP_SUMMARY }).catch((error) => {
    console.error(error instanceof Error ? error.message : "Coverage summary failed");
    process.exitCode = 1;
  });
}
