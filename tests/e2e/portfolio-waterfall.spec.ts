import { readFileSync } from "node:fs";
import { expect, fitsViewport, signUp, test } from "./fixtures";

const fixture = JSON.parse(
  readFileSync(new URL("../../apps/web/public/demo/portfolio-v1.json", import.meta.url), "utf8"),
);
const source = "**/demo/portfolio-v1.json";

test("P&L waterfall previews, selects, converts units and opens its contributing trades", async ({
  page,
  baseURL,
  isMobile,
}, testInfo) => {
  await signUp(page.request, baseURL, "pwater");
  await page.goto("/dashboard/portfolio");
  const panel = page.getByRole("region", { name: "P&L breakdown", exact: true });
  const movements = panel.getByRole("radiogroup", { name: "P&L movements" });
  const profits = movements.getByRole("radio", { name: /^Gross profits/ });
  const losses = movements.getByRole("radio", { name: /^Gross losses/ });
  const fees = movements.getByRole("radio", { name: /^Fees/ });
  await panel.scrollIntoViewIfNeeded();
  await expect(profits).toBeChecked();
  await expect(profits).toHaveAttribute("aria-label", "Gross profits, +$3,694.00, 16 trades");
  await expect(
    panel.getByRole("region", { name: "Gross profits trades", exact: true }),
  ).toBeVisible();
  if (!isMobile) {
    await losses.hover();
    await expect(
      panel.getByRole("region", { name: "Gross losses trades", exact: true }),
    ).toBeVisible();
    await expect(profits).toBeChecked();
    // A preview stays available while the pointer moves into its contributor list.
    await panel.getByRole("heading", { name: "Gross losses", exact: true }).hover();
    await expect(
      panel.getByRole("region", { name: "Gross losses trades", exact: true }),
    ).toBeVisible();
    await page.getByRole("heading", { name: "Realized P&L by asset", exact: true }).hover();
    await expect(
      panel.getByRole("region", { name: "Gross profits trades", exact: true }),
    ).toBeVisible();
    await losses.hover();
    const previewTrade = panel.getByRole("button", { name: /^Inspect .* Gross losses$/ }).first();
    await previewTrade.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(previewTrade).toBeFocused();
    await expect(losses).toBeChecked();
  }
  if (isMobile) await losses.tap();
  else await losses.click();
  await expect(losses).toBeChecked();
  const inspect = panel.getByRole("button", { name: /^Inspect .* Gross losses$/ }).first();
  await inspect.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
  await losses.focus();
  await page.keyboard.press("ArrowRight");
  await expect(fees).toBeFocused();
  await expect(fees).toBeChecked();
  await expect(panel.getByRole("status")).toHaveText("Fees. -$128.83. 26 trades.");
  await page.keyboard.press("End");
  await expect(movements.getByRole("radio", { name: /^Net P&L/ })).toBeChecked();
  await page.keyboard.press("ArrowRight");
  await expect(profits).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  await expect(profits).toBeChecked();
  await panel.getByRole("button", { name: "% of equity", exact: true }).click();
  const chart = panel.getByRole("img", { name: /^P&L waterfall/ });
  await expect(chart.getByText("+13.78%", { exact: true })).toBeVisible();
  await expect(panel.getByRole("table").getByRole("row", { name: /^Net P&L/ })).toContainText(
    "+$2,495.57",
  );
  await expect(panel.getByRole("table").getByRole("row", { name: /^Net P&L/ })).toContainText(
    "9.31%",
  );
  await panel.getByRole("button", { name: "USD", exact: true }).click();
  await expect(chart.getByText("+$3.7K", { exact: true })).toBeVisible();

  // The original period filter drives the bridge; changing it morphs the existing bars.
  const period = page.getByRole("button", { name: "7 days", exact: true });
  const bar = (await chart.locator("rect[data-total]").first().elementHandle())!;
  // Start sampling with the click, before a slow runner can miss the transition.
  const recording = await period.evaluateHandle(
    (button, bar) => ({
      samples: new Promise<number[]>((resolve) => {
        button.addEventListener(
          "click",
          async () => {
            const heights: number[] = [];
            for (let frame = 0; frame < 50; frame++) {
              await new Promise(requestAnimationFrame);
              heights.push(bar.getBoundingClientRect().height);
            }
            resolve(heights);
          },
          { once: true, capture: true },
        );
      }),
    }),
    bar,
  );
  await period.click();
  const samples = await recording.evaluate((recording) => recording.samples);
  await recording.dispose();
  await bar.dispose();
  if (!isMobile)
    expect(new Set(samples.map((height) => height.toFixed(2))).size).toBeGreaterThan(2);
  else expect(Math.max(...samples.slice(4)) - Math.min(...samples.slice(4))).toBeLessThan(0.01);
  await expect(profits).toHaveAttribute("aria-label", "Gross profits, +$1,762.00, 7 trades");
  for (const period of ["All time", "30 days", "7 days", "30 days"]) {
    await page.getByRole("button", { name: period, exact: true }).click();
  }
  await panel.scrollIntoViewIfNeeded();
  await expect(chart.getByText("+$3.7K", { exact: true })).toBeVisible();
  await expect(profits).toHaveAttribute("aria-label", "Gross profits, +$3,694.00, 16 trades");

  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => fitsViewport(page)).toBe(true);
    await expect
      .poll(() =>
        panel.evaluate((node) => {
          const bounds = node.getBoundingClientRect();
          return [...node.querySelectorAll("button, dt, dd, svg")].every((child) => {
            const rect = child.getBoundingClientRect();
            return rect.left >= bounds.left && rect.right <= bounds.right;
          });
        }),
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: isMobile ? 390 : 1440, height: 1100 });
  await panel.scrollIntoViewIfNeeded();
  await panel.getByRole("heading", { name: "P&L breakdown", exact: true }).click();
  await expect(chart.getByText("-$1.1K", { exact: true })).toBeVisible();
  await expect(chart.getByText("-$128.8", { exact: true })).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await testInfo.attach("pnl-waterfall-dark", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    document.documentElement.dataset.accent = "blue";
  });
  await testInfo.attach("pnl-waterfall-light", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });
});

test("P&L waterfall contains zero and negative bridges without inventing contributions", async ({
  page,
  baseURL,
}, testInfo) => {
  await signUp(page.request, baseURL, "pzero");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const loss = {
    ...fixture.trades[0],
    id: "DEMO-099",
    asset: "BTC",
    side: "long",
    quantityMicros: 1000000,
    entryDate: "2026-10-07",
    entryPriceCents: 100000,
    entryFeeCents: 100,
    exit: { date: "2026-10-10", priceCents: 90000, feeCents: 100 },
  };
  await page.route(source, (route) => route.fulfill({ json: { ...fixture, trades: [] } }));
  await page.goto("/dashboard/portfolio");
  const panel = page.getByRole("region", { name: "P&L breakdown", exact: true });
  const movements = panel.getByRole("radiogroup", { name: "P&L movements" });
  for (const name of [/^Gross profits/, /^Gross losses/, /^Fees/, /^Net P&L/]) {
    await movements.getByRole("radio", { name }).click();
    await expect(panel.getByText("No trades in this period", { exact: true })).toBeVisible();
  }
  await expect(panel.getByRole("table").getByRole("row")).toHaveCount(5);
  await expect(panel.getByRole("button", { name: /^Inspect/ })).toHaveCount(0);
  await page.unroute(source);
  await page.route(source, (route) =>
    route.fulfill({
      json: {
        ...fixture,
        trades: [loss],
        points: fixture.points.map((point: { date: string; prices: Record<string, number> }) => ({
          ...point,
          prices: { ...point.prices, BTC: point.date < "2026-10-10" ? 100000 : 90000 },
        })),
      },
    }),
  );
  await page.reload();
  await movements.getByRole("radio", { name: /^Net P&L/ }).click();
  await expect(panel.getByRole("status")).toHaveText("Net P&L. -$102.00. 1 trade.");
  await expect(panel.getByRole("button", { name: "Inspect DEMO-099 Net P&L" })).toBeVisible();
  await panel.getByRole("button", { name: "% of equity", exact: true }).click();
  await expect(panel.getByRole("img").getByText("-0.41%", { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      panel.locator("svg rect[data-total]").evaluateAll((bars) =>
        bars.every((bar) => {
          const { y, height } = (bar as SVGGraphicsElement).getBBox();
          return (
            Number.isFinite(y) &&
            Number.isFinite(height) &&
            y >= 0 &&
            height >= 0 &&
            y + height <= 280
          );
        }),
      ),
    )
    .toBe(true);
  expect(await fitsViewport(page)).toBe(true);
  await testInfo.attach("pnl-waterfall-negative", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });
});
