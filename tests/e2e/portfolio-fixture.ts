import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Route } from "@playwright/test";
import { test as base } from "./fixtures";

export const fixture = JSON.parse(
  readFileSync(new URL("../../apps/api/tests/fixtures/portfolio-v1.json", import.meta.url), "utf8"),
);
export const source = /\/api\/portfolio(?:\?|$)/;
const cache = new Map<string, unknown>();

/** What the API would answer for a scenario, calculated by the accounting it runs. */
export function referenceSnapshot(data: unknown, query: Record<string, string> = {}) {
  // URL parameters are text. The reference calculator receives the decoded JSON query.
  const decoded = query.offset === undefined ? query : { ...query, offset: Number(query.offset) };
  const input = JSON.stringify({ fixture: data, query: decoded });
  let value = cache.get(input);
  if (value === undefined) {
    const calculator = process.env.DEXERA_PORTFOLIO_FIXTURE;
    if (!calculator) throw new Error("tests/e2e/global-setup.ts did not build portfolio_fixture.");
    value = JSON.parse(
      execFileSync(calculator, { input, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }),
    );
    cache.set(input, value);
  }
  return value;
}

/** The id the API gives the trade with that number in the scenario. */
export const tradeId = (number: string) => `de300000-${number}`;

export function fulfillPortfolio(route: Route, options: Parameters<Route["fulfill"]>[0]) {
  const scenario = options?.json as { points?: unknown } | undefined;
  if (!scenario?.points) return route.fulfill(options);
  const query = Object.fromEntries(new URL(route.request().url()).searchParams);
  return route.fulfill({ json: referenceSnapshot(scenario, query) });
}

/** Existing visual regressions use API responses calculated from the archived reference. */
export const test = base.extend<{ portfolioReference: undefined }>({
  portfolioReference: [
    async ({ page }, use) => {
      await page.route(source, (route) => fulfillPortfolio(route, { json: fixture }));
      await use(undefined);
    },
    { auto: true },
  ],
});
