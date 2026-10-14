import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isPortfolioSnapshot, type PortfolioPeriod } from "@dexera/api-client";

/** Contract integration: use the Rust calculation, never a second TS accounting implementation. */
export function snapshot(period: PortfolioPeriod = "30d") {
  const fixture = JSON.parse(
    readFileSync(new URL("../../api/tests/fixtures/portfolio-v1.json", import.meta.url), "utf8"),
  );
  const { json }: { json: unknown } = JSON.parse(
    execFileSync(
      "cargo",
      ["run", "--quiet", "--locked", "-p", "dexera-api", "--example", "portfolio_fixture"],
      {
        cwd: fileURLToPath(new URL("../../../", import.meta.url)),
        input: JSON.stringify({ fixture, query: { period } }),
        encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024,
      },
    ),
  );
  if (!isPortfolioSnapshot(json)) throw new Error("Rust snapshot violates the generated contract");
  return json;
}
