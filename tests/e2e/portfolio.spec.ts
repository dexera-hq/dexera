import { expect, fitsViewport, PHONE, settled, signUp } from "./fixtures";

import { fixture, fulfillPortfolio, source, test } from "./portfolio-fixture";

test("Performance shows a compact daily readout and only shows previous with Compare", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "preadout");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/dashboard/portfolio");
  const panel = page.getByRole("region", { name: "Performance", exact: true });
  const compare = panel.getByRole("checkbox", { name: "Compare", exact: true });
  await expect(compare).not.toBeChecked();
  await expect(panel.getByText("Last 30 days", { exact: true })).toBeVisible();
  await expect(panel.getByRole("heading", { level: 3 })).toHaveCount(0);
  for (const [name, change] of [
    ["Equity", "13.76%"],
    ["Realized P&L", "25.76%"],
    ["Unrealized P&L", "729.09%"],
    ["Drawdown", "1.65 pts"],
  ]) {
    const tab = panel.getByRole("tab", { name, exact: true });
    await expect(tab.getByText(change!, { exact: true })).toBeVisible();
    await expect(tab).toHaveCSS("padding-top", "12px");
    await tab.click();
    const slider = panel.getByRole("slider");
    await slider.focus();
    await page.keyboard.press("Home");
    const tip = panel.getByTestId("performance-tooltip");
    await expect(tip.locator("p")).toHaveCount(2);
    await expect(tip.locator("p").first()).toHaveText("Sep 11");
    await expect(tip).not.toContainText("previous");
    const firstValue = await tip.locator("p").nth(1).innerText();
    await page.keyboard.press("ArrowRight");
    await expect(tip.locator("p").first()).toHaveText("Sep 12");
    await expect(tip.locator("p")).toHaveCount(2);
    await expect(tip).not.toContainText("previous");
    await compare.check();
    await slider.focus();
    await page.keyboard.press("Home");
    await expect(tip.locator("p")).toHaveCount(3);
    await expect(tip.locator("p").last()).toHaveText("N/A previous");
    await page.keyboard.press("ArrowRight");
    await expect(tip.locator("p").last()).toHaveText(`${firstValue} previous`);
    await compare.uncheck();
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(tip.locator("p")).toHaveCount(2);
    await expect(tip).not.toContainText("previous");
  }
});

test(
  "Performance readout compares adjacent days and fits responsive layouts",
  PHONE,
  async ({ page, baseURL, isMobile }, testInfo) => {
    await signUp(page.request, baseURL, "preadoutlayout");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/dashboard/portfolio");
    const panel = page.getByRole("region", { name: "Performance", exact: true });
    const compare = panel.getByRole("checkbox", { name: "Compare", exact: true });
    await expect(compare).not.toBeChecked();
    await panel.getByRole("tab", { name: "Equity", exact: true }).click();
    const plot = panel.getByRole("slider");
    const chart = panel.locator('[data-y-axis="left"]');
    await expect(chart).toHaveCount(1);
    await expect
      .poll(() =>
        chart.evaluate((node) => {
          const plot = node.querySelector('[role="slider"]')!.getBoundingClientRect();
          const gutter = node.children[1]!.getBoundingClientRect();
          return gutter.right <= plot.left && gutter.width === 48;
        }),
      )
      .toBe(true);
    if (isMobile) await plot.tap({ position: { x: 1, y: 20 } });
    else {
      await plot.hover({ position: { x: 1, y: 20 } });
      // Leave hover mode before keyboard inspection: screenshot scrolling can fire pointerleave.
      await page.mouse.move(0, 0);
    }
    await plot.focus();
    await page.keyboard.press("End");
    const tip = panel.getByTestId("performance-tooltip");
    await expect(tip.locator("p")).toHaveCount(2);
    await expect(tip).not.toContainText("previous");
    await testInfo.attach("performance-tooltip-without-compare", {
      body: await panel.screenshot(),
      contentType: "image/png",
    });
    await page.keyboard.press("ArrowLeft");
    await expect(tip.locator("p").first()).toHaveText("Oct 10");
    const previous = await tip.locator("p").nth(1).innerText();
    await compare.check();
    await plot.focus();
    await page.keyboard.press("End");
    await expect(tip.locator("p").last()).toHaveText(`${previous} previous`);
    await expect(tip.locator("p").nth(1)).toHaveText("$30,501.93");
    await expect(tip.locator("p").first()).toHaveCSS("font-size", "12px");
    await expect(tip.locator("p").nth(1)).toHaveCSS("font-size", "16px");
    await expect(tip.locator("p").last()).toHaveCSS("font-size", "12px");
    await testInfo.attach("performance-daily-tooltip", {
      body: await panel.screenshot(),
      contentType: "image/png",
    });
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 1100 });
      await plot.focus();
      await page.keyboard.press("End");
      await expect.poll(() => fitsViewport(page)).toBe(true);
      await expect
        .poll(() =>
          tip.evaluate((node) =>
            [...node.children].every((line) => line.scrollWidth <= node.parentElement!.clientWidth),
          ),
        )
        .toBe(true);
    }
    await page.setViewportSize({ width: isMobile ? 390 : 1440, height: 1100 });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await plot.focus();
    await page.keyboard.press("End");
    await testInfo.attach("performance-daily-tooltip-light", {
      body: await panel.screenshot(),
      contentType: "image/png",
    });
    await page.getByRole("button", { name: "All time", exact: true }).click();
    await expect(panel.getByText("Last 60 days", { exact: true })).toBeVisible();
    await expect(compare).toHaveCount(0);
    await plot.focus();
    await page.keyboard.press("End");
    await expect(tip.locator("p")).toHaveCount(2);
    await expect(tip).not.toContainText("previous");
    await expect(
      panel
        .getByRole("tab", { name: "Realized P&L", exact: true })
        .getByText("N/A", { exact: true }),
    ).toBeVisible();
  },
);

test(
  "portfolio starts with Performance and exposes metric and period controls",
  PHONE,
  async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "panalytics");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/dashboard/portfolio");
    const performance = page.getByRole("region", { name: "Performance", exact: true });
    await expect(performance).toBeVisible();
    await expect(page.getByRole("region", { name: "Portfolio metrics" })).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("region").first()).toHaveAccessibleName(
      "Performance",
    );
    await expect(
      performance.getByRole("heading", { name: "Performance", exact: true }),
    ).toBeInViewport();
    const chartMetric = performance.getByRole("tablist", { name: "Chart metric" });
    await expect(chartMetric.getByRole("tab")).toHaveCount(4);
    await expect(page.getByRole("tablist")).toHaveCount(1);
    for (const name of [
      "Performance period",
      "Equity chart units",
      "Asset order",
      "Asset chart scale",
      "Trade side",
      "Trade result",
    ]) {
      const control = page.getByRole("group", { name, exact: true });
      await expect(control.locator('button[aria-pressed="true"]')).toHaveCount(1);
      await expect(control.locator('button[tabindex="0"]')).toHaveCount(1);
      await expect(control).toHaveCSS("border-radius", "18px");
      await expect(control).toHaveCSS("height", "44px");
      await expect(control.locator('button[aria-pressed="true"]')).toHaveCSS("height", "36px");
      await expect(control.locator('button[aria-pressed="true"]')).toHaveCSS(
        "border-radius",
        "14px",
      );
    }
    for (const [metric, chartName, endingValue] of [
      ["Equity", "Portfolio equity", /Equity \$30,501\.93/],
      ["Realized P&L", "Portfolio realized p&l", /Realized P&L \$2,495\.57/],
      ["Unrealized P&L", "Portfolio unrealized p&l", /Unrealized P&L \$1,038\.00/],
      ["Drawdown", "Portfolio drawdown", /Drawdown -?[\d.]+%/],
    ] as const) {
      await chartMetric.getByRole("tab", { name: metric, exact: true }).click();
      const chart = performance.getByRole("figure", { name: chartName, exact: true });
      await chart.getByRole("slider").focus();
      await page.keyboard.press("End");
      await expect(chart.getByRole("slider")).toHaveAttribute("aria-valuetext", endingValue);
      await expect(chart.getByRole("slider")).toHaveAttribute("aria-valuetext", /Oct 11/);
      await expect(
        page.getByRole("heading", { name: "Closed trade stats", exact: true }),
      ).toBeVisible();
    }
    await chartMetric.getByRole("tab", { name: "Drawdown", exact: true }).focus();
    await page.keyboard.press("Home");
    await expect(chartMetric.getByRole("tab", { name: "Equity", exact: true })).toBeFocused();
    await page.keyboard.press("End");
    await expect(chartMetric.getByRole("tab", { name: "Drawdown", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(
      chartMetric.getByRole("tab", { name: "Unrealized P&L", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowLeft");
    const realized = performance.getByRole("figure", { name: "Portfolio realized p&l" });
    await realized.getByRole("slider").focus();
    await page.keyboard.press("Home");
    await expect(realized.getByRole("slider")).toHaveAttribute(
      "aria-valuetext",
      /Sep 11.*Realized P&L \$0\.00/,
    );
    await page.getByRole("button", { name: "7 days", exact: true }).click();
    await expect(performance.getByText("Last 7 days", { exact: true })).toBeVisible();
    await expect(realized.getByRole("table").getByRole("row")).toHaveCount(9);
    await realized.getByRole("slider").focus();
    await page.keyboard.press("Home");
    await expect(realized.getByRole("slider")).toHaveAttribute(
      "aria-valuetext",
      /Oct 4.*Realized P&L \$0\.00/,
    );
    await page.getByRole("button", { name: "30 days", exact: true }).click();
    await expect(performance.getByText("Last 30 days", { exact: true })).toBeVisible();
  },
);

test("portfolio analytics link movements and assets to trades across viewport sizes", async ({
  page,
  baseURL,
}, testInfo) => {
  await signUp(page.request, baseURL, "panalyticslinks");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/dashboard/portfolio");
  const performance = page.getByRole("region", { name: "Performance", exact: true });
  await performance.getByRole("tab", { name: "Realized P&L", exact: true }).click();
  const movements = page.getByRole("radiogroup", { name: "Equity movements" });
  await movements.getByRole("radio", { name: /^Realized gains/ }).click();
  const inspect = page.getByRole("button", { name: /^Inspect .* Realized gains$/ }).first();
  await inspect.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
  await movements.getByRole("radio", { name: /^Realized gains/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(movements.getByRole("radio", { name: /^Unrealized change/ })).toBeChecked();
  await page.keyboard.press("End");
  await expect(movements.getByRole("radio", { name: /^Ending equity/ })).toBeChecked();
  const date = page.getByRole("slider", { name: "Asset performance date" });
  await date.focus();
  await page.keyboard.press("Home");
  await expect(date).toHaveAttribute(
    "aria-valuetext",
    "Sep 11. AAVE $0.00. AVAX $0.00. BNB $0.00. BTC $0.00. ETH $0.00. LINK $0.00. SOL $0.00. UNI $0.00",
  );
  await page.keyboard.press("End");
  await expect(date).toHaveAttribute("aria-valuetext", /^Oct 11/);
  await page.getByRole("button", { name: "Independent", exact: true }).click();
  await expect(page.getByRole("button", { name: "Independent", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page
    .getByRole("group", { name: "Asset order" })
    .getByRole("button", { name: "Name", exact: true })
    .click();
  await page.getByRole("button", { name: "View ETH trades", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Search trades" })).toBeFocused();
  await expect(page.getByRole("searchbox", { name: "Search trades" })).toHaveValue("ETH");
  await expect(
    page
      .getByRole("table", { name: "Closed trades" })
      .getByRole("button", { name: /^View (BTC|SOL) trade/ }),
  ).toHaveCount(0);
  for (const width of [390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await fitsViewport(page), `Analytics fit ${width}px`).toBe(true);
    await expect
      .poll(() =>
        performance.evaluate((panel) => {
          const bounds = panel.getBoundingClientRect();
          const style = getComputedStyle(panel);
          return [...panel.children].every((child) => {
            const childBounds = child.getBoundingClientRect();
            return (
              childBounds.left >= bounds.left + Number.parseFloat(style.paddingLeft) &&
              childBounds.right <= bounds.right - Number.parseFloat(style.paddingRight)
            );
          });
        }),
      )
      .toBe(true);
  }
  await page.setViewportSize({
    width: testInfo.project.name.startsWith("mobile") ? 390 : 1440,
    height: 1100,
  });
  await page.getByRole("heading", { name: "Equity change", exact: true }).scrollIntoViewIfNeeded();
  await testInfo.attach("portfolio-analytics", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await testInfo.attach("portfolio-assets", {
    body: await page
      .getByRole("region", { name: "Realized P&L by asset" })
      .screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await testInfo.attach("portfolio-exposure", {
    body: await page
      .getByRole("region", { name: "Open exposure" })
      .screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await performance.scrollIntoViewIfNeeded();
  expect(await fitsViewport(page)).toBe(true);
  await testInfo.attach("portfolio-performance", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
});

test("Performance compares equal periods and explains unavailable history", async ({
  page,
  baseURL,
}, testInfo) => {
  await signUp(page.request, baseURL, "pcompare");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/dashboard/portfolio");
  const performance = page.getByRole("region", { name: "Performance", exact: true });
  const metrics = performance.getByRole("tablist", { name: "Chart metric" });
  const compare = performance.getByRole("checkbox", { name: "Compare", exact: true });
  await metrics.getByRole("tab", { name: "Realized P&L", exact: true }).click();
  await compare.check();
  const realized = performance.getByRole("figure", { name: "Portfolio realized p&l" });
  await expect(realized.getByRole("columnheader")).toHaveCount(3);
  await realized.getByRole("slider").focus();
  await page.keyboard.press("Home");
  await expect(realized.getByRole("slider")).toHaveAttribute(
    "aria-valuetext",
    /Sep 11.*Previous: Aug 12.*Realized P&L \$0\.00.*Previous period \$0\.00/,
  );
  await page.keyboard.press("End");
  await expect(realized.getByRole("slider")).toHaveAttribute(
    "aria-valuetext",
    /Oct 11.*Previous: Sep 11.*Realized P&L \$2,495\.57.*Previous period \$1,984\.36/,
  );
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  await realized.getByRole("slider").focus();
  await page.keyboard.press("Home");
  await expect(realized.getByRole("slider")).toHaveAttribute(
    "aria-valuetext",
    /Oct 4.*Previous: Sep 27.*Realized P&L \$0\.00.*Previous period \$0\.00/,
  );
  await expect(realized.getByRole("row")).toHaveCount(9);
  await page.getByRole("button", { name: "All time", exact: true }).click();
  await expect(compare).toHaveCount(0);
  await expect(realized.getByRole("columnheader")).toHaveCount(2);
  await page.getByRole("button", { name: "30 days", exact: true }).click();
  await expect(compare).toBeChecked();
  for (const [metric, chartName, value] of [
    ["Equity", "equity", /Previous period \$26,813\.38/],
    ["Unrealized P&L", "unrealized p&l", /Previous period -?\$[\d,.]+/],
    ["Drawdown", "drawdown", /Previous period -?[\d.]+%/],
  ] as const) {
    await metrics.getByRole("tab", { name: metric, exact: true }).click();
    const chart = performance.getByRole("figure", { name: `Portfolio ${chartName}`, exact: true });
    await chart.getByRole("slider").focus();
    await page.keyboard.press("End");
    await expect(chart.getByRole("slider")).toHaveAttribute("aria-valuetext", value);
  }
  await metrics.getByRole("tab", { name: "Equity", exact: true }).click();
  for (const width of [390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 1100 });
    expect(await fitsViewport(page), `Comparison fits ${width}px`).toBe(true);
    await expect
      .poll(() =>
        metrics.evaluate((list) => {
          const panel = list.closest("section")!;
          const tabs = [...list.querySelectorAll('[role="tab"]')];
          const columns = panel.clientWidth < 640 ? 2 : 4;
          return tabs.every((tab, index) => {
            const rect = tab.getBoundingClientRect();
            const bounds = panel.getBoundingClientRect();
            const padding = getComputedStyle(tab);
            const summary = document.getElementById(tab.getAttribute("aria-describedby")!)!;
            return (
              rect.left >= bounds.left &&
              rect.right <= bounds.right &&
              [...summary.children].every((child) => {
                const childBounds = child.getBoundingClientRect();
                return (
                  childBounds.left >= rect.left + Number.parseFloat(padding.paddingLeft) &&
                  childBounds.right <= rect.right - Number.parseFloat(padding.paddingRight)
                );
              }) &&
              (index < columns || rect.top > tabs[0]!.getBoundingClientRect().top)
            );
          });
        }),
      )
      .toBe(true);
  }
  await page.setViewportSize({
    width: testInfo.project.name.startsWith("mobile") ? 390 : 1440,
    height: 1100,
  });
  await performance.getByRole("heading", { name: "Performance", exact: true }).click();
  await performance.scrollIntoViewIfNeeded();
  await testInfo.attach("performance-comparison-dark", {
    body: await performance.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    document.documentElement.dataset.accent = "blue";
  });
  await testInfo.attach("performance-comparison-light", {
    body: await performance.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await compare.uncheck();
  await expect(performance.getByRole("columnheader")).toHaveCount(2);

  // Fewer than two full windows also disables comparison, even with a fixed period selected.
  await page.route(source, (route) =>
    fulfillPortfolio(route, {
      json: { ...fixture, points: fixture.points.slice(0, 10), trades: [] },
    }),
  );
  await page.reload();
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  await expect(compare).toHaveCount(0);
});

test("portfolio periods keep history and keyboard chart navigation in sync", async ({
  page,
  baseURL,
}, testInfo) => {
  await signUp(page.request, baseURL, "port");
  if (testInfo.project.name.startsWith("mobile"))
    await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard/portfolio");
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Open positions" }).getByRole("row")).toHaveCount(4);
  const history = page.getByRole("table", { name: "Closed trades" });
  await expect(history.getByRole("row")).toHaveCount(27);
  const firstChange = await page.getByTestId("period-change").innerText();
  await page
    .getByRole("group", { name: "Performance period" })
    .getByRole("button", { name: "7 days" })
    .click();
  await expect(history.getByRole("row")).toHaveCount(10);
  await expect(page.getByTestId("period-change")).not.toHaveText(firstChange);
  const period = page.getByRole("group", { name: "Performance period" });
  await period.getByRole("button", { name: "7 days" }).focus();
  await page.keyboard.press("End");
  await expect(period.getByRole("button", { name: "All time" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(history.getByRole("row")).toHaveCount(39);
  await page
    .getByRole("tablist", { name: "Chart metric" })
    .getByRole("tab", { name: "Drawdown" })
    .click();
  const chart = page.getByRole("figure", { name: "Portfolio drawdown" });
  await chart.getByRole("slider").focus();
  await page.keyboard.press("End");
  await expect(chart.getByRole("slider")).toHaveAttribute("aria-valuetext", /Oct 11.*%/);
  await page
    .getByRole("tablist", { name: "Chart metric" })
    .getByRole("tab", { name: "Equity", exact: true })
    .click();
  await period.getByRole("button", { name: "30 days", exact: true }).click();
  await expect(history.getByRole("row")).toHaveCount(27);
});

test(
  "portfolio history filters, sorting and trade details agree on desktop and phone",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await signUp(page.request, baseURL, "phistory");
    if (testInfo.project.name.startsWith("mobile"))
      await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard/portfolio");
    await page
      .getByRole("group", { name: "Performance period" })
      .getByRole("button", { name: "All time" })
      .click();
    const history = page.getByRole("table", { name: "Closed trades" });
    await expect(history.getByRole("row")).toHaveCount(39);
    await page.getByRole("searchbox", { name: "Search trades" }).fill("BTC");
    await page
      .getByRole("group", { name: "Trade side" })
      .getByRole("button", { name: "Short", exact: true })
      .click();
    await page
      .getByRole("group", { name: "Trade result" })
      .getByRole("button", { name: "Losses", exact: true })
      .click();
    await expect(history.getByRole("row")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "View BTC trade DEMO-016" })).toBeVisible();
    await page.getByRole("searchbox", { name: "Search trades" }).fill("unknown asset");
    await expect(page.getByRole("heading", { name: "No matching trades" })).toBeVisible();
    await page.getByRole("button", { name: "Clear filters", exact: true }).first().click();
    await expect(history.getByRole("row")).toHaveCount(39);
    await history.getByRole("button", { name: /^Sort by Net result/ }).click();
    await expect(history.getByRole("columnheader", { name: /Net result/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    const trade = page.getByRole("button", { name: "View BTC trade DEMO-016" });
    await trade.focus();
    await page.keyboard.press("Enter");
    const detail = page.getByRole("dialog", { name: "BTC short trade" });
    await expect(detail).toBeVisible();
    await expect(detail.getByText("DEMO-016 · USD perpetual")).toBeVisible();
    await expect(detail.getByText("Entry fee", { exact: true })).toBeVisible();
    await expect(detail.getByText("Exit fee", { exact: true })).toBeVisible();
    await expect(detail.getByText("-$214.42", { exact: true })).toHaveCount(2);
    await expect
      .poll(() =>
        detail.evaluate((node) => {
          const bounds = node.getBoundingClientRect();
          return bounds.left >= 0 && Math.abs(bounds.right - window.innerWidth) < 1;
        }),
      )
      .toBe(true);
    await testInfo.attach("portfolio-trade-detail", {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
    await expect(trade).toBeFocused();
  },
);

test("portfolio charts fit responsive layouts and render in both themes", async ({
  page,
  baseURL,
}, testInfo) => {
  await signUp(page.request, baseURL, "pthemes");
  await page.goto("/dashboard/portfolio");
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "30 days", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  for (const width of [390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await fitsViewport(page), `Portfolio fits ${width}px`).toBe(true);
  }
  await page.setViewportSize({
    width: testInfo.project.name.startsWith("mobile") ? 390 : 1440,
    height: 1000,
  });
  // Fresh values avoid capturing an odometer between digits. Also verify the actual SVG
  // finishes drawing, complementing the screen-reader chart data checked in other cases.
  await page.reload();
  const equity = page.getByRole("figure", { name: "Portfolio equity" });
  await expect(equity.locator("path").first()).toHaveAttribute("d", /^M.+L/);
  await expect
    .poll(async () =>
      equity
        .locator("clipPath rect")
        .evaluate((rect) => Number(rect.getAttribute("width")) / rect.closest("svg")!.clientWidth),
    )
    .toBeGreaterThan(0.999);
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    document.documentElement.dataset.accent = "blue";
  });
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
  await testInfo.attach("portfolio-light", {
    body: await page.screenshot({
      fullPage: testInfo.project.name.startsWith("mobile"),
      animations: "disabled",
    }),
    contentType: "image/png",
  });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
    document.documentElement.dataset.accent = "neutral";
  });
  await page.setViewportSize({
    width: testInfo.project.name.startsWith("mobile") ? 390 : 1440,
    height: 1000,
  });
  expect(await fitsViewport(page), "Final dark viewport fits").toBe(true);
  await testInfo.attach("portfolio-dark", {
    body: await page.screenshot({
      fullPage: testInfo.project.name.startsWith("mobile"),
      animations: "disabled",
    }),
    contentType: "image/png",
  });
});

test("portfolio loading, unavailable source, malformed source and retry are usable without debug controls", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "pstate");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let answer!: () => void;
  const second = new Promise<void>((resolve) => {
    answer = resolve;
  });
  let attempts = 0;
  await page.route(source, async (route) => {
    attempts += 1;
    if (attempts === 1) {
      await gate;
      await fulfillPortfolio(route, { status: 503, body: "Unavailable" });
    } else if (attempts === 2) {
      await second;
      await fulfillPortfolio(route, { json: { version: 1 } });
    } else await fulfillPortfolio(route, { json: fixture });
  });
  await page.goto("/dashboard/portfolio");
  await expect(page.getByRole("status").filter({ hasText: "Loading portfolio" })).toHaveCount(1);
  await expect(page.getByRole("main").locator("[skullet-reveal]")).toHaveAttribute(
    "aria-busy",
    "true",
  );
  release();
  await expect(page.getByText("Portfolio unavailable")).toBeVisible();
  await page.getByRole("button", { name: "Retry loading" }).click();
  // The first alert fades out before the second arrives, so there is only ever one.
  await expect(page.getByText("Portfolio unavailable")).toHaveCount(0);
  answer();
  await expect(page.getByText("Portfolio unavailable")).toBeVisible();
  await page.getByRole("button", { name: "Retry loading" }).click();
  await expect(page.getByRole("table", { name: "Closed trades" })).toBeVisible();
  expect(attempts).toBe(3);
});

test("empty portfolio, no closed trades, no open positions and long notes remain readable", async ({
  page,
  baseURL,
}, testInfo) => {
  await signUp(page.request, baseURL, "pempty");
  await page.setViewportSize({ width: 390, height: 844 });
  let body = { ...fixture, points: [], trades: [] };
  await page.route(source, (route) => fulfillPortfolio(route, { json: body }));
  await page.goto("/dashboard/portfolio");
  await expect(
    page.getByRole("heading", { name: "Connect a wallet to see your portfolio" }),
  ).toBeVisible();
  body = { ...fixture, trades: [] };
  await page.reload();
  await expect(page.getByRole("heading", { name: "No open positions" })).toBeVisible();
  const emptyTrades = page.getByRole("heading", { name: "No closed trades in this period" });
  await expect(emptyTrades).toHaveCount(2);
  await expect(emptyTrades.nth(0)).toBeVisible();
  await expect(emptyTrades.nth(1)).toBeVisible();
  await expect(page.getByText("Not available", { exact: true })).toBeVisible();
  body = {
    ...fixture,
    trades: fixture.trades
      .filter((trade: { exit: unknown }) => trade.exit)
      .map((trade: object) => ({
        ...trade,
        note: "Long demo note: ".repeat(25),
      })),
  };
  await page.reload();
  await expect(page.getByRole("heading", { name: "No open positions" })).toBeVisible();
  await page
    .getByRole("table", { name: "Closed trades" })
    .getByRole("button", { name: /^View .* trade/ })
    .first()
    .click();
  await expect(page.getByRole("dialog").getByText(/Long demo note:/)).toBeVisible();
  await expect
    .poll(() =>
      page.getByRole("dialog").evaluate((node) => {
        const bounds = node.getBoundingClientRect();
        return bounds.left >= 0 && Math.abs(bounds.right - window.innerWidth) < 1;
      }),
    )
    .toBe(true);
  expect(await fitsViewport(page)).toBe(true);
  await testInfo.attach("portfolio-long-note", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
});

test(
  "portfolio requires a session and participates in dashboard navigation",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await page.goto("/dashboard/portfolio");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fportfolio/);
    await settled(page);
    await signUp(page.request, baseURL, "pnav");
    await page.goto("/dashboard/terminal");
    if (testInfo.project.name.startsWith("mobile"))
      await page.getByRole("button", { name: "Open navigation" }).click();
    await page
      .getByRole("link", { name: "Portfolio", exact: true })
      .filter({ visible: true })
      .click();
    await expect(page).toHaveURL(/\/dashboard\/portfolio/);
    await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
  },
);
