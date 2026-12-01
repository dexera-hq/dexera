import { API_ERRORS, isPortfolioSnapshot } from "../../packages/api-client/src/index";
import { expect, fitsViewport, hydrated, signUp, test } from "./fixtures";
import { connect, installWallet } from "./wallet";

const endpoint = /\/api\/portfolio(?:\?|$)/;

test("the portfolio, labelled as simulated, refreshes without losing chart controls, filters or an open drawer", async ({
  page,
  baseURL,
}) => {
  await installWallet(page);
  await signUp(page.request, baseURL, "plive");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const response = page.waitForResponse(
    (response) => endpoint.test(response.url()) && response.request().method() === "GET",
  );
  await page.goto("/dashboard/portfolio");
  const initial = await response;
  expect(initial.status()).toBe(200);
  const data: unknown = await initial.json();
  expect(isPortfolioSnapshot(data)).toBe(true);
  // Mocks show nothing of a portfolio before a wallet is connected, as in production.
  expect(data).toMatchObject({ source: "hyperliquid", curve: [], trades: [] });
  await hydrated(page);
  await connect(page);
  await expect(page.getByText("Simulated Hyperliquid", { exact: true })).toBeVisible();
  const performance = page.getByRole("region", { name: "Performance", exact: true });
  await performance.getByRole("tab", { name: "Realized P&L", exact: true }).click();
  await page.getByRole("button", { name: "Shared scale", exact: true }).click();
  const exposure = page.getByRole("region", { name: "Open exposure", exact: true });
  const current = await (await page.request.get("/api/portfolio?period=30d")).json();
  expect(isPortfolioSnapshot(current)).toBe(true);
  // The time-driven venue also has flat intervals. Preserve that truthful empty state too.
  let instrument = "all";
  if (current.exposure.pairs.length) {
    const pair = exposure.locator("[data-exposure-legend]").first();
    instrument = (await pair.getAttribute("data-exposure-legend"))!;
    await pair.click();
  } else {
    await expect(exposure.locator("[data-exposure-legend]")).toHaveCount(0);
    await expect(exposure).toContainText("No open positions");
  }
  await expect(exposure).toHaveAttribute("data-exposure-focus", instrument!);
  await page.getByRole("searchbox", { name: "Search trades" }).fill("BTC");
  await expect(page.getByRole("status").filter({ hasText: /of \d+ trades/ })).toContainText(
    /\d+ of \d+ trades/,
  );
  const row = page
    .getByRole("table", { name: "Closed trades" })
    .getByRole("button", { name: /^View BTC trade/ })
    .first();
  await row.click();
  await expect(
    page
      .getByRole("region", { name: "Trade journal", exact: true })
      .getByRole("textbox", { name: "Notes", exact: true }),
  ).toBeEnabled();
  const title = await page.getByRole("dialog").innerText();
  await expect(page.getByRole("dialog")).toHaveText(title, { useInnerText: true });
  await expect(exposure).toHaveAttribute("data-exposure-focus", instrument!);
  await page.keyboard.press("Escape");
  await expect(performance.getByRole("tab", { name: "Realized P&L", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("button", { name: "Shared scale", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("searchbox", { name: "Search trades" })).toHaveValue("BTC");
  expect(await fitsViewport(page)).toBe(true);
  expect(
    await page.evaluate(async () => {
      const response = await fetch("/api/portfolio?owner=someone");
      await response.text();
      return response.status;
    }),
  ).toBe(400);
});

test("late responses and malformed snapshots cannot replace the current query", async ({
  page,
  baseURL,
}) => {
  await installWallet(page);
  await signUp(page.request, baseURL, "pstale");
  await page.goto("/dashboard/portfolio");
  await hydrated(page);
  await connect(page);
  const all = await page.request.get("/api/portfolio?period=all");
  const { curve } = await all.json();
  const days = Math.round((curve.at(-1).at_ms - curve[0].at_ms) / 86_400_000);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requested = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route(endpoint, async (route) => {
    if (new URL(route.request().url()).searchParams.get("period") === "7d") {
      started();
      await gate;
      await route.fulfill({ status: 503, json: { error: API_ERRORS.portfolio_unavailable.error } });
    } else await route.continue();
  });
  await page.goto("/dashboard/portfolio");
  await expect(page.getByRole("table", { name: "Closed trades" })).toBeVisible();
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  await requested;
  await page.getByRole("button", { name: "All time", exact: true }).click();
  await expect(page.getByText(`Last ${days} days`, { exact: true })).toBeVisible();
  release();
  await expect(page.getByText(`Last ${days} days`, { exact: true })).toBeVisible();
  await expect(page.getByText("Portfolio unavailable", { exact: true })).toHaveCount(0);
  await page.unroute(endpoint);
  await page.route(endpoint, (route) => route.fulfill({ json: {} }));
  await page.getByRole("button", { name: "30 days", exact: true }).click();
  await expect(page.getByText(/Update failed/)).toBeVisible();
  await expect(page.getByText(`Last ${days} days`, { exact: true })).toBeVisible();
});
