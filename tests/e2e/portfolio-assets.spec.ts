import type { Locator } from "@playwright/test";
import { expect, fitsViewport, PHONE, signUp } from "./fixtures";

import { fixture, fulfillPortfolio, source, test } from "./portfolio-fixture";

/** Arm in the browser before the click so a slow protocol round trip cannot miss the spring. */
async function recordTransition(trigger: Locator, target: Locator, property: "path" | "left") {
  const element = (await target.elementHandle())!;
  const recording = await trigger.evaluateHandle(
    (button, { element, property }) => ({
      samples: new Promise<(string | number)[]>((resolve) => {
        button.addEventListener(
          "click",
          async () => {
            const frames: (string | number)[] = [];
            for (let frame = 0; frame < 45; frame++) {
              frames.push(
                property === "path"
                  ? element.getAttribute("d")!
                  : element.getBoundingClientRect().left,
              );
              await new Promise(requestAnimationFrame);
            }
            resolve(frames);
          },
          { once: true, capture: true },
        );
      }),
    }),
    { element, property },
  );
  await trigger.click();
  const samples = await recording.evaluate((recording) => recording.samples);
  await recording.dispose();
  await element.dispose();
  return samples;
}

test(
  "asset hover emphasizes one chart and restores flat-trend dimming without sticky touch",
  PHONE,
  async ({ page, baseURL, isMobile }, testInfo) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const data = structuredClone(fixture);
    for (const point of data.points) point.prices.UNI = 10000;
    for (const trade of data.trades) {
      if (trade.asset === "UNI") {
        trade.entryPriceCents = 10000;
        trade.entryFeeCents = 0;
        if (trade.exit) {
          trade.exit.feeCents = 0;
          trade.exit.priceCents = 10000;
        }
      }
    }
    await page.route(source, (route) => fulfillPortfolio(route, { json: data }));
    await signUp(page.request, baseURL, "phover");
    await page.goto("/dashboard/portfolio");
    const panel = page.getByRole("region", { name: "Realized P&L by asset", exact: true });
    const cards = panel.getByRole("listitem");
    const active = panel.locator('[data-asset][data-flat="true"]').first();
    const other = panel.locator('[data-asset][data-flat="false"]').first();
    const content = active.locator("div").first();
    const otherContent = other.locator("div").first();
    await expect(cards).toHaveCount(8);
    await panel.scrollIntoViewIfNeeded();
    await expect(content).toHaveCSS("opacity", "0.28");
    await expect(otherContent).toHaveCSS("opacity", "1");
    const chart = active.locator("figure svg");
    if (isMobile) {
      await chart.tap({ position: { x: 1, y: 20 } });
      await expect(content).toHaveCSS("opacity", "0.28");
      await expect(otherContent).toHaveCSS("opacity", "1");
    } else {
      await chart.hover({ position: { x: 1, y: 20 } });
      await expect(content).toHaveCSS("opacity", "1");
      await expect(otherContent).toHaveCSS("opacity", "0.28");
      await expect(other.getByRole("button")).toHaveCSS("opacity", "1");
      await testInfo.attach("asset-multiples-hover-dark", {
        body: await panel.screenshot(),
        contentType: "image/png",
      });
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
      await testInfo.attach("asset-multiples-hover-light", {
        body: await panel.screenshot(),
        contentType: "image/png",
      });
      await other.locator("figure svg").hover();
      await expect(otherContent).toHaveCSS("opacity", "1");
      await expect(content).toHaveCSS("opacity", "0.28");
      await panel.getByRole("heading", { level: 2 }).hover();
      await expect(content).toHaveCSS("opacity", "0.28");
      await expect(otherContent).toHaveCSS("opacity", "1");
      await panel.getByRole("switch", { name: "Dim flat trends" }).uncheck();
      await chart.hover();
      await expect(otherContent).toHaveCSS("opacity", "0.28");
      await panel.getByRole("heading", { level: 2 }).hover();
      await expect(content).toHaveCSS("opacity", "1");
      await expect(otherContent).toHaveCSS("opacity", "1");
    }
  },
);

test(
  "asset small multiples synchronize mouse, touch and keyboard",
  PHONE,
  async ({ page, baseURL, isMobile }) => {
    await signUp(page.request, baseURL, "passet");
    await page.goto("/dashboard/portfolio");
    const panel = page.getByRole("region", { name: "Realized P&L by asset", exact: true });
    await panel.scrollIntoViewIfNeeded();
    const slider = panel.getByRole("slider", { name: "Asset performance date" });
    const cards = panel.getByRole("listitem");
    await expect(cards).toHaveCount(8);
    await expect(panel.getByRole("button", { name: /^Choose assets/ })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Independent", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await slider.focus();
    await page.keyboard.press("Home");
    await expect(slider).toHaveAttribute(
      "aria-valuetext",
      "Sep 11. AAVE $0.00. AVAX $0.00. BNB $0.00. BTC $0.00. ETH $0.00. LINK $0.00. SOL $0.00. UNI $0.00",
    );
    await expect(panel.getByText("1 of 31", { exact: true })).toBeVisible();
    await page.keyboard.press("PageUp");
    await expect(slider).toHaveAttribute("aria-valuetext", /^Sep 18/);
    await expect(panel.getByRole("status")).toContainText("Total");
    await page.keyboard.press("End");
    await expect(panel.getByText("31 of 31", { exact: true })).toBeVisible();
    const end = await slider.getAttribute("aria-valuetext");
    const svg = cards.first().locator("figure svg");
    if (isMobile) await svg.tap({ position: { x: 1, y: 20 } });
    else await svg.hover({ position: { x: 1, y: 20 } });
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
    const circles = panel.locator("figure circle");
    await expect(circles).toHaveCount(16);
    await expect
      .poll(() =>
        circles.evaluateAll((nodes) =>
          nodes.every((node) => Math.abs(Number(node.getAttribute("cx"))) < 0.1),
        ),
      )
      .toBe(true);
    if (isMobile) {
      const box = (await svg.boundingBox())!;
      const touch = await page.context().newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: box.x + 1, y: box.y + 20 }],
      });
      for (let step = 1; step <= 6; step++)
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: box.x + 1 + ((box.width - 2) * step) / 6, y: box.y + 20 }],
        });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(slider).toHaveAttribute("aria-valuenow", "30");
      const scrollBefore = await page.evaluate(() => window.scrollY);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: box.x + box.width / 2, y: box.y + 40 }],
      });
      for (let step = 1; step <= 6; step++)
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: box.x + box.width / 2, y: box.y + 40 - step * 20 }],
        });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore);
      await touch.detach();
      await expect(svg.locator("..")).toHaveCSS("touch-action", "pan-y");
    }
    if (!isMobile) {
      await panel.getByRole("heading", { level: 2 }).hover();
      await expect(slider).toHaveAttribute("aria-valuetext", end!);
    }
    await slider.focus();
    await page.keyboard.press("Escape");
    await expect(slider).toHaveAttribute("aria-valuetext", end!);
  },
);

test(
  "asset scales and ordering animate while preserving the selected period",
  PHONE,
  async ({ page, baseURL, isMobile }) => {
    await signUp(page.request, baseURL, "pscale");
    await page.goto("/dashboard/portfolio");
    const panel = page.getByRole("region", { name: "Realized P&L by asset", exact: true });
    const cards = panel.getByRole("listitem");
    await expect(cards).toHaveCount(8);
    const slider = panel.getByRole("slider", { name: "Asset performance date" });
    const end = await slider.getAttribute("aria-valuetext");
    const assetPath = cards
      .filter({ has: page.getByRole("heading", { name: "SOL", exact: true }) })
      .locator('path[data-series="asset"]');
    await expect(assetPath).toHaveAttribute("d", /^M[^HV]+H.+V/);
    const before = await assetPath.getAttribute("d");
    const contextPath = cards
      .filter({ has: page.getByRole("heading", { name: "SOL", exact: true }) })
      .locator('path[data-series="portfolio"]');
    await expect(contextPath).toHaveAttribute("d", /^M[^HV]+L/);
    const contextBefore = await contextPath.getAttribute("d");
    const paths = await recordTransition(
      panel.getByRole("button", { name: "Shared scale", exact: true }),
      assetPath,
      "path",
    );
    expect(paths.at(-1)).not.toBe(before);
    await expect(contextPath).toHaveAttribute("d", contextBefore!);
    if (isMobile) expect(new Set(paths.slice(4)).size).toBe(1);
    else expect(new Set(paths).size).toBeGreaterThan(2);
    const positions = (await recordTransition(
      panel
        .getByRole("group", { name: "Asset order" })
        .getByRole("button", { name: "Name", exact: true }),
      cards.filter({ has: page.getByRole("heading", { name: "AAVE", exact: true }) }),
      "left",
    )) as number[];
    if (isMobile)
      expect(Math.max(...positions.slice(4)) - Math.min(...positions.slice(4))).toBeLessThan(0.01);
    else expect(new Set(positions.map((left) => left.toFixed(2))).size).toBeGreaterThan(2);
    await expect(cards.getByRole("heading", { level: 3 })).toHaveText([
      "AAVE",
      "AVAX",
      "BNB",
      "BTC",
      "ETH",
      "LINK",
      "SOL",
      "UNI",
    ]);
    await panel.getByRole("button", { name: "Change %", exact: true }).click();
    await expect(panel.getByRole("status")).toHaveText("Sorted by Change %.");
    for (const period of ["7 days", "All time", "30 days"])
      await page.getByRole("button", { name: period, exact: true }).click();
    await expect(slider).toHaveAttribute("aria-valuetext", end!);
    await panel.getByRole("button", { name: "P&L", exact: true }).click();
    await panel.getByRole("button", { name: "Independent", exact: true }).click();
  },
);

test("asset small multiples fit responsive widths and both themes", async ({
  page,
  baseURL,
  isMobile,
}, testInfo) => {
  await signUp(page.request, baseURL, "playout");
  await page.goto("/dashboard/portfolio");
  const panel = page.getByRole("region", { name: "Realized P&L by asset", exact: true });
  await expect(panel.getByRole("listitem")).toHaveCount(8);
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1100 });
    await expect.poll(() => fitsViewport(page)).toBe(true);
    await expect
      .poll(() =>
        panel.locator("figure").evaluateAll((charts) =>
          charts.flatMap((chart) => {
            const bounds = chart.getBoundingClientRect();
            return [...chart.querySelectorAll("span")].flatMap((label) => {
              const r = label.getBoundingClientRect();
              return r.width === 0 || (r.left >= bounds.left - 1 && r.right <= bounds.right + 1)
                ? []
                : [
                    {
                      text: label.textContent,
                      className: label.className,
                      left: r.left,
                      right: r.right,
                      chartLeft: bounds.left,
                      chartRight: bounds.right,
                    },
                  ];
            });
          }),
        ),
      )
      .toEqual([]);
    await expect
      .poll(() =>
        panel.evaluate((node) => {
          const bounds = node.getBoundingClientRect();
          return [...node.querySelectorAll("button, h3, strong, svg")].every((child) => {
            const r = child.getBoundingClientRect();
            return r.left >= bounds.left && r.right <= bounds.right;
          });
        }),
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: isMobile ? 390 : 1440, height: 1100 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await testInfo.attach("asset-multiples-dark", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await testInfo.attach("asset-multiples-light", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });
});

test("asset membership ranks closed trades and limits to eight responsive cards", async ({
  page,
  baseURL,
  isMobile,
}, testInfo) => {
  const data = structuredClone(fixture);
  for (const [i, point] of data.points.entries()) point.prices.LONGCOIN12 = 10_000 + i * 100;
  const extra = {
    id: "DEMO-090",
    asset: "LONGCOIN12",
    side: "short",
    quantityMicros: 20_000_000,
    entryDate: data.points[31].date,
    entryPriceCents: data.points[31].prices.LONGCOIN12,
    entryFeeCents: 1,
    exit: {
      date: data.points[59].date,
      priceCents: data.points[59].prices.LONGCOIN12,
      feeCents: 1,
    },
    note: "",
  };
  data.trades.push(extra);
  await page.route(source, (route) => fulfillPortfolio(route, { json: data }));
  await signUp(page.request, baseURL, "pcap");
  await page.goto("/dashboard/portfolio");
  const panel = page.getByRole("region", { name: "Realized P&L by asset" });
  const cards = panel.getByRole("listitem");
  await expect(cards).toHaveCount(8);
  await expect(cards.getByRole("heading", { name: "LONGCOIN12", exact: true })).toHaveCount(0);
  for (let index = 1; index < 5; index++)
    data.trades.push({ ...extra, id: `DEMO-${String(90 + index).padStart(3, "0")}` });
  await page.reload();
  await expect(cards).toHaveCount(8);
  await expect(cards.getByRole("heading", { name: "LONGCOIN12", exact: true })).toBeVisible();
  await expect(cards.getByRole("heading", { name: "UNI", exact: true })).toHaveCount(0);
  await panel.getByRole("button", { name: "Name", exact: true }).click();
  const negative = cards.filter({
    has: page.getByRole("heading", { name: "LONGCOIN12", exact: true }),
  });
  await expect(negative).toContainText("-$2,800.10");
  await expect(negative.getByText("N/A", { exact: true })).toBeVisible();
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1100 });
    await expect.poll(() => fitsViewport(page)).toBe(true);
    await expect
      .poll(() =>
        cards.evaluateAll((nodes) => {
          const top = nodes[0]!.getBoundingClientRect().top;
          const container = nodes[0]!.closest("section")!;
          const style = getComputedStyle(container);
          const width =
            container.clientWidth -
            Number.parseFloat(style.paddingLeft) -
            Number.parseFloat(style.paddingRight);
          return (
            nodes.filter((n) => Math.abs(n.getBoundingClientRect().top - top) < 1).length ===
            (width >= 640 ? 4 : 2)
          );
        }),
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: isMobile ? 390 : 1440, height: 1100 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await testInfo.attach("asset-multiples-eight", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });
});

test("asset membership adapts to sparse and empty periods", async ({ page, baseURL }) => {
  const data = structuredClone(fixture);
  await page.route(source, (route) => fulfillPortfolio(route, { json: data }));
  await signUp(page.request, baseURL, "psparse");
  await page.goto("/dashboard/portfolio");
  const panel = page.getByRole("region", { name: "Realized P&L by asset" });
  const cards = panel.getByRole("listitem");
  await expect(cards).toHaveCount(8);
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  await expect(cards).toHaveCount(7);
  await expect(cards.getByRole("heading", { name: "UNI", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "30 days", exact: true }).click();
  await expect(cards).toHaveCount(8);
  data.trades = data.trades.filter((trade: { asset: string }) =>
    ["BTC", "ETH", "SOL", "UNI"].includes(trade.asset),
  );
  await page.reload();
  await expect(cards).toHaveCount(4);
  data.trades = [];
  await page.reload();
  await expect(cards).toHaveCount(0);
  await expect(
    panel.getByRole("heading", { name: "No closed trades in this period" }),
  ).toBeVisible();
});
