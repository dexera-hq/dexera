import { API_ERRORS, isPortfolioSnapshot } from "../../packages/api-client/src/index";
import { expect, fitsViewport, signUp, test } from "./fixtures";

const endpoint = /\/api\/portfolio(?:\?|$)/;
const stream = "**/api/portfolio/stream?**";

test("Rust portfolio streams update without losing chart controls, filters or an open drawer", async ({
  page,
  baseURL,
}) => {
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
  const performance = page.getByRole("region", { name: "Performance", exact: true });
  await performance.getByRole("tab", { name: "Realized P&L", exact: true }).click();
  await performance.getByRole("checkbox", { name: "Compare", exact: true }).check();
  await page.getByRole("button", { name: "Shared scale", exact: true }).click();
  const exposure = page.getByRole("region", { name: "Open exposure", exact: true });
  const pair = exposure.locator("[data-exposure-legend]").first();
  const instrument = await pair.getAttribute("data-exposure-legend");
  await pair.click();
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
  const title = await page.getByRole("dialog").innerText();
  const before = Number(await page.locator("main").getAttribute("data-portfolio-observed-at"));
  await expect
    .poll(
      async () => Number(await page.locator("main").getAttribute("data-portfolio-observed-at")),
      { timeout: 12_000 },
    )
    .toBeGreaterThan(before);
  await expect(page.getByRole("dialog")).toHaveText(title, { useInnerText: true });
  await expect(exposure).toHaveAttribute("data-exposure-focus", instrument!);
  await page.keyboard.press("Escape");
  await expect(performance.getByRole("tab", { name: "Realized P&L", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(performance.getByRole("checkbox", { name: "Compare", exact: true })).toBeChecked();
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

test("an interrupted stream retains the snapshot and reconnects; a revoked session leaves the page", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "preconnect");
  let unavailable = true;
  await page.route(stream, async (route) => {
    if (unavailable)
      await route.fulfill({ status: 503, json: { error: API_ERRORS.portfolio_unavailable.error } });
    else await route.continue();
  });
  await page.goto("/dashboard/portfolio");
  await expect(page.getByText("Reconnecting… Showing the last available snapshot.")).toBeVisible();
  await expect(page.getByRole("table", { name: "Closed trades" })).toBeVisible();
  const before = Number(await page.locator("main").getAttribute("data-portfolio-observed-at"));
  // Keep automatic reconnects unavailable until the explicit Retry starts its snapshot request.
  // Enabling recovery before the click lets an automatic retry remove the button first.
  await page.route(endpoint, async (route) => {
    unavailable = false;
    await route.continue();
  });
  await page.getByRole("button", { name: "Retry loading" }).click();
  await expect(page.getByText(/Reconnecting…/)).toHaveCount(0);
  await expect
    .poll(
      async () => Number(await page.locator("main").getAttribute("data-portfolio-observed-at")),
      { timeout: 12_000 },
    )
    .toBeGreaterThan(before);
  expect(
    await page.evaluate(async () => {
      const response = await fetch("/api/auth/session", { method: "DELETE" });
      await response.text();
      return response.status;
    }),
  ).toBe(204);
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fportfolio/);
});

test("late responses and malformed stream snapshots cannot replace the current query", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "pstale");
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
  await expect(page.getByText("Last 60 days", { exact: true })).toBeVisible();
  release();
  await expect(page.getByText("Last 60 days", { exact: true })).toBeVisible();
  await expect(page.getByText("Portfolio unavailable", { exact: true })).toHaveCount(0);
  await page.route(stream, (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: 'data: {"type":"snapshot","snapshot":{}}\n\n',
    }),
  );
  await page.getByRole("button", { name: "30 days", exact: true }).click();
  await expect(page.getByText(/Reconnecting…/)).toBeVisible();
  await expect(page.getByText("Last 30 days", { exact: true })).toBeVisible();
});
