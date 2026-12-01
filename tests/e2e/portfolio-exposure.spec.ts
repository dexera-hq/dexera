import type { Locator, Page } from "@playwright/test";
import { expect, fitsViewport, PHONE, signUp } from "./fixtures";
import { fixture, fulfillPortfolio, source, test } from "./portfolio-fixture";

const region = (page: Page) => page.getByRole("region", { name: "Open exposure", exact: true });
const node = (panel: Locator, id: string) => panel.locator(`[data-exposure-node="${id}"]`);
const legend = (panel: Locator, id: string) => panel.locator(`[data-exposure-legend="${id}"]`);

/** The midpoint of the label guide sits inside the actual, currently painted sector. */
async function sectorPoint(panel: Locator, id: string) {
  await panel.getByRole("group", { name: "Open exposure sunburst" }).scrollIntoViewIfNeeded();
  return node(panel, id)
    .locator("path")
    .nth(1)
    .evaluate((element) => {
      const path = element as SVGPathElement;
      const point = path.getPointAtLength(path.getTotalLength() / 2);
      const screen = new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM()!);
      return { x: screen.x, y: screen.y };
    });
}

test(
  "exposure synchronizes sectors and legend, drills into sides and supports keyboard and touch",
  PHONE,
  async ({ page, baseURL, isMobile }, testInfo) => {
    await signUp(page.request, baseURL, "exposure");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/dashboard/portfolio");
    const panel = region(page);
    const chart = panel.getByRole("group", { name: "Open exposure sunburst" });
    const summary = panel.locator("dl").first();
    await expect(panel).toHaveAttribute("data-exposure-focus", "all");
    await expect(panel.locator("[data-exposure-legend]")).toHaveCount(3);
    expect(
      await panel
        .locator("[data-exposure-legend]")
        .evaluateAll((items) => items.map((item) => item.getAttribute("data-exposure-legend"))),
    ).toEqual(["BTC-PERP", "ETH-PERP", "SOL-PERP"]);
    const totalSummary = await summary.innerText();
    await chart.scrollIntoViewIfNeeded();
    await testInfo.attach("exposure-overview-dark", {
      body: await panel.screenshot(),
      contentType: "image/png",
    });
    if (!isMobile) {
      const point = await sectorPoint(panel, "BTC-PERP/long");
      await page.mouse.move(point.x, point.y);
      await expect(panel.getByRole("tooltip")).toContainText("BTC-PERP / Long");
      await expect(node(panel, "BTC-PERP")).toHaveCSS("opacity", "1");
      await expect(legend(panel, "BTC-PERP")).toHaveAttribute("data-active", "true");
      await expect(node(panel, "ETH-PERP")).toHaveCSS("opacity", "0.28");
      await expect(summary).toHaveText(totalSummary, { useInnerText: true });
      await legend(panel, "SOL-PERP").hover();
      await expect(node(panel, "SOL-PERP/short")).toHaveCSS("opacity", "1");
      await expect(node(panel, "BTC-PERP/long")).toHaveCSS("opacity", "0.28");
      await expect(panel.getByRole("tooltip")).toContainText("SOL-PERP");
      await testInfo.attach("exposure-hover", {
        body: await panel.screenshot(),
        contentType: "image/png",
      });
      await panel.getByRole("heading").hover();
      await expect(panel.getByRole("tooltip")).toHaveCount(0);
      await expect(node(panel, "BTC-PERP/long")).toHaveCSS("opacity", "1");
    }
    const point = await sectorPoint(panel, "BTC-PERP/long");
    if (isMobile) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
    await expect(panel).toHaveAttribute("data-exposure-focus", "BTC-PERP");
    await expect(summary).not.toHaveText(totalSummary, { useInnerText: true });
    await expect(legend(panel, "BTC-PERP/short")).toContainText("$0.00");
    await expect(node(panel, "BTC-PERP/short").locator("path").first()).toHaveAttribute("d", "");
    await legend(panel, "BTC-PERP/short").click();
    await expect(panel.getByRole("tooltip")).toContainText("$0.00");
    await expect(panel).toHaveAttribute("data-exposure-focus", "BTC-PERP");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await chart.getByRole("button", { name: "Back to all pairs" }).click();
    await expect(panel).toHaveAttribute("data-exposure-focus", "all");
    await chart.focus();
    await page.keyboard.press("Home");
    await expect(panel.getByRole("tooltip")).toContainText("BTC-PERP");
    await page.keyboard.press("ArrowDown");
    await expect(panel.getByRole("tooltip")).toContainText("BTC-PERP / Long");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowRight");
    await expect(panel.getByRole("tooltip")).toContainText("ETH-PERP");
    await page.keyboard.press("Enter");
    await expect(panel).toHaveAttribute("data-exposure-focus", "ETH-PERP");
    await page.keyboard.press("End");
    await expect(panel.getByRole("tooltip")).toContainText("ETH-PERP / Short");
    await page.keyboard.press(" ");
    await expect(panel).toHaveAttribute("data-exposure-focus", "ETH-PERP");
    await page.keyboard.press("Escape");
    await legend(panel, "SOL-PERP").click();
    await expect(panel).toHaveAttribute("data-exposure-focus", "SOL-PERP");
    await chart.focus();
    await page.keyboard.press("Backspace");
    await expect(panel).toHaveAttribute("data-exposure-focus", "all");
    await expect(
      panel.getByRole("table", { name: "Open exposure by pair and side" }).getByRole("row"),
    ).toHaveCount(10);
    await expect(summary).toHaveText(totalSummary, { useInnerText: true });
  },
);

test("exposure retains its pair across refresh, failures and filters, then returns when the pair disappears", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "exlive");
  let data = structuredClone(fixture);
  // The next request fails, so its retry reads whatever the data became meanwhile.
  let failing = false;
  await page.route(source, (route) => {
    const down = failing;
    failing = false;
    return down
      ? route.fulfill({
          status: 503,
          json: { error: { code: "unavailable", message: "Portfolio unavailable" } },
        })
      : fulfillPortfolio(route, { json: data });
  });
  const failOn = async (period: string) => {
    failing = true;
    await page.getByRole("button", { name: period, exact: true }).click();
    await expect(
      page.getByText("Update failed. Showing the last available snapshot."),
    ).toBeVisible();
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/dashboard/portfolio");
  const panel = region(page);
  await legend(panel, "BTC-PERP").click();
  const initial = await panel.locator("dl").first().innerText();
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  await expect(page.getByText("Last 7 days", { exact: true })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search trades" }).fill("unmatched");
  await expect(page.getByRole("status").filter({ hasText: /0 of \d+ trades/ })).toBeVisible();
  await expect(panel).toHaveAttribute("data-exposure-focus", "BTC-PERP");
  await expect(panel.locator("dl").first()).toHaveText(initial, { useInnerText: true });
  data.trades.find((trade: { id: string }) => trade.id === "DEMO-019").quantityMicros *= 2;
  await failOn("30 days");
  await page.getByRole("button", { name: "Retry loading" }).click();
  await expect(panel.locator("dl").first()).not.toHaveText(initial, { useInnerText: true });
  await expect(panel).toHaveAttribute("data-exposure-focus", "BTC-PERP");
  data.trades = data.trades.filter((trade: { id: string }) => trade.id !== "DEMO-019");
  await failOn("All time");
  await page.getByRole("button", { name: "Retry loading" }).click();
  await expect(panel).toHaveAttribute("data-exposure-focus", "all");
  await expect(legend(panel, "BTC-PERP")).toHaveCount(0);
  await expect(panel.getByRole("status")).toContainText("no longer has open exposure");
  data.trades = data.trades.filter((trade: { exit: unknown }) => trade.exit);
  await failOn("7 days");
  await page.getByRole("button", { name: "Retry loading" }).click();
  await expect(panel.getByText("No open positions", { exact: true })).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "No open positions", exact: true }),
  ).toBeDisabled();
  await expect(panel.locator("[data-exposure-legend]")).toHaveCount(0);
  await expect(panel.locator("dl").first()).toContainText("$0.00");
});

test("hedges, tiny parts and both themes fit every exposure layout", async ({
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(60_000);
  await signUp(page.request, baseURL, "exlayout");
  const data = structuredClone(fixture);
  const btc = data.trades.find((trade: { id: string }) => trade.id === "DEMO-019");
  data.trades.push({ ...btc, id: "DEMO-091", side: "short" });
  data.trades.push({
    ...btc,
    id: "DEMO-092",
    asset: "AAVE",
    quantityMicros: 100,
    entryPriceCents: data.points.at(-1).prices.AAVE,
    entryFeeCents: 0,
  });
  await page.route(source, (route) => fulfillPortfolio(route, { json: data }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/dashboard/portfolio");
  const panel = region(page);
  await expect(legend(panel, "AAVE-PERP")).toBeVisible();
  await expect(node(panel, "AAVE-PERP").locator("text")).toHaveCSS("opacity", "0");
  for (const theme of ["dark", "light"]) {
    await page.evaluate(
      (theme) => document.documentElement.setAttribute("data-theme", theme),
      theme,
    );
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 1100 });
      await panel.scrollIntoViewIfNeeded();
      expect(await fitsViewport(page)).toBe(true);
      const layout = await panel.evaluate((element) => {
        const chart = element
          .querySelector('[aria-label="Open exposure sunburst"]')!
          .getBoundingClientRect();
        const legend = element
          .querySelector('[aria-label="Exposure pairs"]')!
          .getBoundingClientRect();
        const style = getComputedStyle(element);
        const content =
          element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return {
          width: chart.width,
          beside: legend.left >= chart.right,
          stacked: legend.top >= chart.bottom,
          content,
        };
      });
      expect(layout.width).toBeLessThanOrEqual(340);
      expect(layout.content >= 640 ? layout.beside : layout.stacked).toBe(true);
      await testInfo.attach(`exposure-${theme}-${width}`, {
        body: await panel.screenshot(),
        contentType: "image/png",
      });
    }
  }
  await legend(panel, "BTC-PERP").click();
  const summary = panel.locator("dl").first();
  await expect(summary.locator("div").filter({ hasText: "Net notional" }).locator("dd")).toHaveText(
    "$0.00",
  );
  await expect(legend(panel, "BTC-PERP/long")).toContainText("50.00%");
  await expect(legend(panel, "BTC-PERP/short")).toContainText("50.00%");
  await testInfo.attach("exposure-hedged-pair-light", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });
  await legend(panel, "BTC-PERP/short").focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await expect(panel.getByRole("tooltip")).toContainText("BTC-PERP / Short");
  await testInfo.attach("exposure-inspection-light", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });
});

test("exposure morphs from the current frame during rapid zoom and back, and skips motion when reduced", async ({
  page,
  baseURL,
}, testInfo) => {
  await signUp(page.request, baseURL, "exmotion");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/dashboard/portfolio");
  const panel = region(page);
  await panel.scrollIntoViewIfNeeded();
  await expect(node(panel, "BTC-PERP/long")).toBeAttached();
  const samples = await panel.evaluate(async (element) => {
    const path = element.querySelector('[data-exposure-node="BTC-PERP/long"] > path')!;
    const original = path.getAttribute("d");
    const sample = () => path.getAttribute("d");
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    (element.querySelector('[data-exposure-legend="BTC-PERP"]') as HTMLButtonElement).click();
    const forward: (string | null)[] = [];
    for (let i = 0; i < 6; i++) {
      await frame();
      forward.push(sample());
    }
    const beforeReverse = sample();
    (element.querySelector('[aria-label="Back to all pairs"]') as HTMLButtonElement).click();
    const immediateReverse = sample();
    const backward: (string | null)[] = [];
    for (let i = 0; i < 40; i++) {
      await frame();
      backward.push(sample());
    }
    return {
      original,
      forward,
      beforeReverse,
      immediateReverse,
      backward,
      sameNode: path === element.querySelector('[data-exposure-node="BTC-PERP/long"] > path'),
    };
  });
  expect(new Set(samples.forward).size).toBeGreaterThan(2);
  expect(new Set(samples.backward).size).toBeGreaterThan(2);
  expect(samples.immediateReverse).toEqual(samples.beforeReverse);
  expect(samples.sameNode).toBe(true);
  await expect(panel).toHaveAttribute("data-exposure-focus", "all");
  await expect(node(panel, "BTC-PERP/long").locator("path").first()).toHaveAttribute(
    "d",
    samples.original!,
  );
  await legend(panel, "BTC-PERP").click();
  await testInfo.attach("exposure-zoom-normal-motion", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await panel.getByRole("navigation").getByRole("button", { name: "All pairs" }).click();
  const frames = await panel.evaluate(async (element) => {
    const path = element.querySelector('[data-exposure-node="SOL-PERP/short"] > path')!;
    (element.querySelector('[data-exposure-legend="SOL-PERP"]') as HTMLButtonElement).click();
    const values = [];
    for (let i = 0; i < 6; i++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      values.push(path.getAttribute("d"));
    }
    return values;
  });
  expect(new Set(frames).size).toBe(1);
  await expect(panel).toHaveAttribute("data-exposure-focus", "SOL-PERP");
});
