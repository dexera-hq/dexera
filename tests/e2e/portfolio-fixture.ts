import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Route } from "@playwright/test";
import { test as base } from "./fixtures";

export const fixture = JSON.parse(
  readFileSync(new URL("../../apps/api/tests/fixtures/portfolio-v1.json", import.meta.url), "utf8"),
);
export const source = /\/api\/portfolio(?:\?|$)/;
const root = fileURLToPath(new URL("../../", import.meta.url));
const cache = new Map<string, { status: number; json: unknown }>();

/** Legacy reference scenarios cross the same Rust calculation boundary as the live mock. */
export function referenceSnapshot(data: unknown, query: Record<string, string> = {}) {
  const input = JSON.stringify({ fixture: data, query });
  let value = cache.get(input);
  if (!value) {
    value = JSON.parse(
      execFileSync(
        "cargo",
        ["run", "--quiet", "--locked", "-p", "dexera-api", "--example", "portfolio_fixture"],
        { cwd: root, input, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
      ),
    );
    cache.set(input, value!);
  }
  return value!;
}

export function fulfillPortfolio(route: Route, options: Parameters<Route["fulfill"]>[0]) {
  const legacy = options?.json as { points?: unknown } | undefined;
  if (!legacy?.points) return route.fulfill(options);
  const query = Object.fromEntries(new URL(route.request().url()).searchParams);
  return route.fulfill(referenceSnapshot(legacy, query));
}

/** Existing visual regressions use API responses calculated from the archived reference. */
export const test = base.extend<{ portfolioReference: undefined }>({
  portfolioReference: [
    async ({ page }, use) => {
      await page.route(source, (route) => fulfillPortfolio(route, { json: fixture }));
      // Hold the fixture stream until cancelled. Dedicated live tests verify real SSE and recovery.
      await page.route("**/api/portfolio/stream?**", () => new Promise<void>(() => {}));
      await use(undefined);
    },
    { auto: true },
  ],
});
