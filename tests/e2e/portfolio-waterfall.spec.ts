import { expect, fitsViewport, PHONE, signUp } from "./fixtures";

import { fixture, fulfillPortfolio, source, test } from "./portfolio-fixture";

test("Equity waterfall fills the desktop details height and keeps neutral endpoints gray", async ({
  page,
  baseURL,
}, testInfo) => {
  await signUp(page.request, baseURL, "pheight");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/dashboard/portfolio");
  const panel = page.getByRole("region", { name: "Equity change", exact: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1100 });
    const end = panel.getByRole("radio", { name: /^Ending equity/ });
    await end.click();
    await expect
      .poll(() =>
        panel.evaluate((node) => {
          const svg = node.querySelector('svg[role="img"]')!.getBoundingClientRect();
          const details = node
            .querySelector('section[aria-label="Ending equity details"]')!
            .getBoundingClientRect();
          return details.left > svg.right
            ? Math.abs(svg.height - details.height) < 1
            : Math.abs(svg.height - 280) < 1;
        }),
      )
      .toBe(true);
    await expect
      .poll(() =>
        panel.evaluate((node) => {
          const expected = getComputedStyle(node).getPropertyValue("--waterfall-neutral").trim();
          const elements = [...node.querySelectorAll('[data-neutral="true"]')];
          const sample = document.createElement("span");
          sample.style.color = expected;
          node.append(sample);
          const color = getComputedStyle(sample).color;
          sample.remove();
          return (
            elements.length >= 5 &&
            elements.every((element) => getComputedStyle(element).color === color)
          );
        }),
      )
      .toBe(true);
    await expect.poll(() => fitsViewport(page)).toBe(true);
    await testInfo.attach(`waterfall-height-${width}`, {
      body: await panel.screenshot(),
      contentType: "image/png",
    });
  }
});

// Desktop only: a mouse hover regression; touch selection is covered separately.
test("Equity hover keeps the chart and panel stable during rapid contribution changes", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "pstable");
  await page.goto("/dashboard/portfolio");
  const panel = page.getByRole("region", { name: "Equity change", exact: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1100 });
    const radios = panel.getByRole("radio");
    await radios.first().scrollIntoViewIfNeeded();
    const recording = await panel.evaluateHandle((node) => ({
      frames: new Promise<number[][]>((resolve) => {
        const samples: number[][] = [];
        const end = performance.now() + 2400;
        const frame = () => {
          const panel = node.getBoundingClientRect();
          const chart = node.querySelector('svg[role="img"]')!.getBoundingClientRect();
          const exitingInFlow = [
            ...node.querySelectorAll('li[data-contributor][aria-hidden="true"]'),
          ].filter((row) => getComputedStyle(row).position !== "absolute").length;
          samples.push([panel.height, chart.top - panel.top, chart.height, exitingInFlow]);
          if (performance.now() < end) requestAnimationFrame(frame);
          else resolve(samples);
        };
        requestAnimationFrame(frame);
      }),
    }));
    for (const index of [2, 3, 4, 0, 5, 1, 4, 2]) await radios.nth(index).hover();
    const frames = await recording.evaluate((recording) => recording.frames);
    await recording.dispose();
    expect(frames.every((frame) => frame[3] === 0)).toBe(true);
    for (let dimension = 0; dimension < 3; dimension++) {
      const values = frames.map((frame) => frame[dimension]!);
      expect(
        Math.max(...values) - Math.min(...values),
        `width ${width}, dimension ${dimension}`,
      ).toBeLessThan(1);
    }
  }
});

test(
  "Equity insight calculations are available on hover, focus and tap",
  PHONE,
  async ({ page, baseURL, isMobile }, testInfo) => {
    await signUp(page.request, baseURL, "phelp");
    await page.goto("/dashboard/portfolio");
    await page.emulateMedia({ reducedMotion: "reduce" });
    if (isMobile)
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    const insights = page.locator('dl[aria-label="Equity change insights"]');
    const explanations = [
      {
        label: "Fees / realized gains",
        formula: "Fees paid ÷ gross realized gains × 100",
      },
      {
        label: "Unrealized contribution",
        formula:
          "(Ending unrealized P&L − starting unrealized P&L) ÷ (ending equity − starting equity) × 100",
      },
    ];
    for (const { label, formula } of explanations) {
      const trigger = insights.getByRole("button", { name: label, exact: true });
      await trigger.scrollIntoViewIfNeeded();
      // Supporting calculations live in the overlay, never beneath the metric value.
      await expect(insights).not.toContainText(formula);
      if (!isMobile) {
        await trigger.hover();
        await expect(page.getByRole("tooltip")).toContainText(formula);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("tooltip")).toHaveCount(0);
        await page.mouse.move(0, 0);
        await trigger.focus();
        await expect(page.getByRole("tooltip")).toContainText(formula);
        await page.keyboard.press("Enter");
        await expect(page.getByRole("tooltip")).toHaveCount(0);
        await page.keyboard.press("Enter");
      } else {
        await trigger.tap();
      }
      const explanation = page.getByRole("tooltip");
      await expect(explanation).toContainText(formula);
      await expect(explanation).not.toContainText(/Unavailable|Includes|Can be/);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      const bubble = page
        .locator("[data-radix-popper-content-wrapper]")
        .filter({ has: explanation });
      await expect(bubble.locator(":scope > div")).toHaveCSS("font-size", "14px");
      const surface = (node: Element) => {
        const style = getComputedStyle(node);
        return [
          style.backgroundColor,
          style.borderColor,
          style.borderRadius,
          style.boxShadow,
          style.paddingTop,
          style.paddingRight,
        ];
      };
      await expect(bubble.locator(":scope > div")).toHaveCSS(
        "color",
        await insights.evaluate((node) => getComputedStyle(node).color),
      );
      expect(await bubble.locator(":scope > div").evaluate(surface)).toEqual(
        await page.getByTestId("performance-tooltip").locator("..").evaluate(surface),
      );
      const bounds = (await explanation.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await page.screenshot({
        path: testInfo.outputPath(
          `${label.startsWith("Fees") ? "fees" : "unrealized"}-tooltip.png`,
        ),
      });
      await page.keyboard.press("Escape");
      await expect(explanation).toHaveCount(0);
      if (!isMobile) await expect(trigger).toBeFocused();
      else {
        await trigger.tap();
        await expect(explanation).toBeVisible();
        await trigger.tap();
        await expect(explanation).toHaveCount(0);
        await trigger.tap();
        await expect(explanation).toBeVisible();
        await page.getByRole("heading", { name: "Equity change", exact: true }).tap();
        await expect(explanation).toHaveCount(0);
      }
    }
    await fitsViewport(page);
  },
);

test(
  "Equity detail styling keeps proportional contributions and a sliding bar-width indicator",
  PHONE,
  async ({ page, baseURL, isMobile }) => {
    await signUp(page.request, baseURL, "pdetail");
    await page.goto("/dashboard/portfolio");
    const panel = page.getByRole("region", { name: "Equity change", exact: true });
    await panel.scrollIntoViewIfNeeded();
    await expect(panel.getByText("Sep 11 – Oct 11, 2026", { exact: true })).toBeVisible();
    const insights = panel.locator('dl[aria-label="Equity change insights"]');
    await expect(insights.getByRole("term")).toHaveCount(2);
    await expect(
      insights.getByText("Paid fees / gross realized gains", { exact: true }),
    ).toHaveCount(0);
    await expect(insights.getByText("Share of net equity growth", { exact: true })).toHaveCount(0);

    await expect(insights.getByText("3.76%", { exact: true })).toBeVisible();
    await expect(insights.getByText("32.61%", { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "% of start", exact: true }).click();
    await expect(insights.getByText("3.76%", { exact: true })).toBeVisible();
    await expect(insights.getByText("32.61%", { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "USD", exact: true }).click();

    await expect(panel.getByText(/Select a bar to explore/)).toHaveCount(0);
    await expect(panel.locator('svg[data-pnl="positive"]')).toBeVisible();
    const details = panel.getByRole("region", { name: "Realized gains details" });
    await expect(details.locator("li[data-contributor]")).toHaveCount(6);
    await expect(details.getByRole("button", { name: /^Inspect/ })).toHaveCount(5);
    // The bars are a share of all absolute contributions, including the grouped remainder.
    await expect
      .poll(() =>
        details
          .locator("[data-contribution-fill]")
          .evaluateAll((nodes) =>
            nodes.reduce((sum, node) => sum + new DOMMatrix(getComputedStyle(node).transform).a, 0),
          ),
      )
      .toBeCloseTo(1, 3);
    const heading = (await details.getByRole("heading").boundingBox())!;
    const total = (await details
      .getByRole("heading")
      .locator("../..")
      .locator(":scope > div")
      .last()
      .boundingBox())!;
    expect(Math.abs(heading.y + heading.height - total.y - total.height)).toBeLessThan(4);
    await details
      .getByRole("button", { name: "Show 11 trades contributing to Realized gains" })
      .click();
    await expect(details.getByRole("button", { name: /^Inspect/ })).toHaveCount(16);
    const expandedTrade = details.getByRole("button", { name: /^Inspect/ }).nth(5);
    await expect(expandedTrade).toBeFocused();
    await expandedTrade.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(expandedTrade).toBeFocused();

    const indicator = panel.locator("[data-selection-indicator]");
    const losses = panel.getByRole("radio", { name: /^Realized losses/ });
    const recorded = await losses.evaluateHandle(
      (button, indicator) => ({
        samples: new Promise<number[]>((resolve) => {
          button.addEventListener(
            "click",
            async () => {
              const positions: number[] = [];
              for (let i = 0; i < 45; i++) {
                await new Promise(requestAnimationFrame);
                positions.push(indicator.getBoundingClientRect().left);
              }
              resolve(positions);
            },
            { once: true, capture: true },
          );
        }),
      }),
      (await indicator.elementHandle())!,
    );
    if (isMobile) await losses.tap();
    else await losses.click();
    const positions = await recorded.evaluate((recording) => recording.samples);
    await recorded.dispose();
    if (isMobile) expect(new Set(positions.slice(4).map((x) => x.toFixed(2))).size).toBe(1);
    else expect(new Set(positions.map((x) => x.toFixed(2))).size).toBeGreaterThan(2);
    const mark = (await indicator.boundingBox())!;
    const bar = (await panel.locator('rect[data-movement="losses"]').boundingBox())!;
    const label = (await losses.locator("span").boundingBox())!;
    expect(mark.x).toBeCloseTo(bar.x, 1);
    expect(mark.width).toBeCloseTo(bar.width, 1);
    expect(mark.y + mark.height).toBeLessThanOrEqual(label.y);
    if (!isMobile) {
      await panel.getByRole("radio", { name: /^Realized gains/ }).hover();
      await expect(details).toBeVisible();
      await expect(losses).toBeFocused();
    }
  },
);

test(
  "Equity waterfall previews bars and restores the selected movement",
  PHONE,
  async ({ page, baseURL, isMobile }) => {
    await signUp(page.request, baseURL, "pwater");
    await page.goto("/dashboard/portfolio");
    const panel = page.getByRole("region", { name: "Equity change", exact: true });
    const movements = panel.getByRole("radiogroup", { name: "Equity movements" });
    const gains = movements.getByRole("radio", { name: /^Realized gains/ });
    const losses = movements.getByRole("radio", { name: /^Realized losses/ });
    const unrealized = movements.getByRole("radio", { name: /^Unrealized change/ });
    const fees = movements.getByRole("radio", { name: /^Trading fees/ });
    await panel.scrollIntoViewIfNeeded();
    await expect(gains).toBeChecked();
    await expect(gains).toHaveAttribute("aria-label", "Realized gains, +$3,694.00, 16 trades");
    await expect(losses).toHaveAttribute("aria-label", "Realized losses, -$1,069.60, 10 trades");
    const bars = panel.locator("svg rect[data-movement]");
    await expect(bars).toHaveCount(6);
    await expect(panel.locator('rect[data-movement="gains"]')).toHaveAttribute(
      "data-pnl",
      "positive",
    );
    await expect(panel.locator('rect[data-movement="losses"]')).toHaveAttribute(
      "data-pnl",
      "negative",
    );
    await expect(
      panel.getByRole("region", { name: "Realized gains details", exact: true }),
    ).toBeVisible();
    if (!isMobile) {
      await panel.getByRole("heading", { name: "Equity change", exact: true }).hover();
      await expect
        .poll(() =>
          bars.evaluateAll((nodes) =>
            nodes.every((node) => getComputedStyle(node).opacity === "1"),
          ),
        )
        .toBe(true);
      await losses.hover();
      await expect(panel.locator('rect[data-movement="losses"]')).toHaveCSS("opacity", "1");
      await expect
        .poll(() =>
          bars.evaluateAll((nodes) =>
            nodes
              .filter((node) => node.getAttribute("data-movement") !== "losses")
              .every((node) => getComputedStyle(node).opacity === "0.28"),
          ),
        )
        .toBe(true);
      await expect(panel.getByRole("region", { name: "Realized losses details" })).toBeVisible();
      await expect(gains).toBeChecked();
      await panel.getByRole("heading", { name: "Equity change", exact: true }).hover();
      await expect
        .poll(() =>
          bars.evaluateAll((nodes) =>
            nodes.every((node) => getComputedStyle(node).opacity === "1"),
          ),
        )
        .toBe(true);
      await unrealized.hover();
      await expect(
        panel.getByRole("region", { name: "Unrealized change details", exact: true }),
      ).toBeVisible();
      await expect(gains).toBeChecked();
      // Exiting the chart into the right-hand list restores the pinned selection immediately.
      const detailBounds = (await panel
        .getByRole("region", {
          name: "Unrealized change details",
          exact: true,
        })
        .boundingBox())!;
      await page.mouse.move(detailBounds.x + detailBounds.width / 2, detailBounds.y + 20);
      await expect(
        panel.getByRole("region", {
          name: "Realized gains details",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        panel.getByRole("region", {
          name: "Unrealized change details",
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(gains).toBeChecked();
      await expect
        .poll(() =>
          bars.evaluateAll((nodes) =>
            nodes.every((node) => getComputedStyle(node).opacity === "1"),
          ),
        )
        .toBe(true);
      // Leaving above the chart restores the same pinned bar as leaving to the right.
      await losses.hover();
      await expect(panel.getByRole("region", { name: "Realized losses details" })).toBeVisible();
      await panel.getByRole("heading", { name: "Equity change", exact: true }).hover();
      await expect(
        panel.getByRole("region", {
          name: "Realized gains details",
          exact: true,
        }),
      ).toBeVisible();
    }
    if (isMobile) {
      await losses.tap();
      await expect(losses).toBeChecked();
      await expect(panel.getByRole("region", { name: "Realized losses details" })).toBeVisible();
      await expect
        .poll(() =>
          bars.evaluateAll((nodes) =>
            nodes.every((node) => getComputedStyle(node).opacity === "1"),
          ),
        )
        .toBe(true);
    }
  },
);

test(
  "Equity waterfall opens contributing trades and converts keyboard selections",
  PHONE,
  async ({ page, baseURL, isMobile }) => {
    await signUp(page.request, baseURL, "pwaterdetails");
    await page.goto("/dashboard/portfolio");
    const panel = page.getByRole("region", { name: "Equity change", exact: true });
    const movements = panel.getByRole("radiogroup", { name: "Equity movements" });
    const gains = movements.getByRole("radio", { name: /^Realized gains/ });
    const losses = movements.getByRole("radio", { name: /^Realized losses/ });
    const unrealized = movements.getByRole("radio", { name: /^Unrealized change/ });
    const fees = movements.getByRole("radio", { name: /^Trading fees/ });
    await panel.scrollIntoViewIfNeeded();
    if (isMobile) await unrealized.tap();
    else await unrealized.click();
    await expect(unrealized).toBeChecked();
    const inspect = panel.getByRole("button", { name: /^Inspect .* Unrealized change$/ }).first();
    await inspect.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(inspect).toBeFocused();
    await unrealized.focus();
    await page.keyboard.press("ArrowRight");
    await expect(losses).toBeFocused();
    await expect(losses).toBeChecked();
    await page.keyboard.press("ArrowRight");
    await expect(fees).toBeFocused();
    await expect(fees).toBeChecked();
    await expect(panel.getByRole("status")).toHaveText("Trading fees. -$138.85. 29 trades.");
    const lossColor = await panel
      .locator('rect[data-movement="losses"]')
      .evaluate((node) => getComputedStyle(node).color);
    await expect(panel.locator('rect[data-movement="fees"]')).toHaveCSS("color", lossColor);
    await expect(
      panel
        .getByRole("region", { name: "Trading fees details" })
        .locator('[data-pnl="negative"]')
        .first(),
    ).toHaveCSS("color", lossColor);

    await page.keyboard.press("End");
    await expect(movements.getByRole("radio", { name: /^Ending equity/ })).toBeChecked();
    await page.keyboard.press("ArrowRight");
    const start = movements.getByRole("radio", { name: /^Starting equity/ });
    await expect(start).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.press("Home");
    await expect(start).toBeChecked();
    await expect(panel.getByRole("region", { name: "Starting equity details" })).toContainText(
      "Cash balance",
    );
    await gains.click();
    await panel.getByRole("button", { name: "% of start", exact: true }).click();
    const chart = panel.getByRole("img", { name: /^Equity waterfall/ });
    await expect(chart.getByText("+13.78%", { exact: true })).toBeVisible();
    const gainsDetails = panel.getByRole("region", { name: "Realized gains details", exact: true });
    await expect(gainsDetails.getByText("+13.78%", { exact: true })).toHaveCount(1);
    await expect(
      gainsDetails.locator('[data-contributor="DEMO-009"]').getByText("+1.46%", { exact: true }),
    ).toHaveCount(1);
    await expect(
      gainsDetails.locator('[data-contributor="other"]').getByText("+7.60%", { exact: true }),
    ).toHaveCount(1);
    await expect(gainsDetails).not.toContainText("$");
    await losses.click();
    await expect(
      panel
        .getByRole("region", { name: "Realized losses details" })
        .getByText("−3.99%", { exact: true }),
    ).toHaveCount(1);
    await start.click();
    await expect(
      panel
        .getByRole("region", { name: "Starting equity details" })
        .getByText("100.00%", { exact: true }),
    ).toHaveCount(1);
    await movements.getByRole("radio", { name: /^Ending equity/ }).click();
    await expect(
      panel
        .getByRole("region", { name: "Ending equity details" })
        .getByText("113.76%", { exact: true }),
    ).toHaveCount(1);
    await expect(
      panel.getByRole("table").getByRole("row", { name: /^Ending equity/ }),
    ).toContainText("$30,501.93");
    await expect(
      panel.getByRole("table").getByRole("row", { name: /^Ending equity/ }),
    ).toContainText("113.76%");
    await panel.getByRole("button", { name: "USD", exact: true }).click();
    await gains.click();
    await expect(gainsDetails.getByText("+$3,694.00", { exact: true })).toHaveCount(1);
    await expect(chart.getByText("+$3.7K", { exact: true })).toBeVisible();
  },
);

test(
  "Equity waterfall animates period changes and fits responsive layouts",
  PHONE,
  async ({ page, baseURL, isMobile }, testInfo) => {
    // Period changes, both units at five widths and theme captures exceed 30s on CI.
    test.setTimeout(60_000);
    await signUp(page.request, baseURL, "pwatermotion");
    await page.goto("/dashboard/portfolio");
    const panel = page.getByRole("region", { name: "Equity change", exact: true });
    const movements = panel.getByRole("radiogroup", { name: "Equity movements" });
    const gains = movements.getByRole("radio", { name: /^Realized gains/ });
    const losses = movements.getByRole("radio", { name: /^Realized losses/ });
    const unrealized = movements.getByRole("radio", { name: /^Unrealized change/ });
    const fees = movements.getByRole("radio", { name: /^Trading fees/ });
    const chart = panel.getByRole("img", { name: /^Equity waterfall/ });
    await expect(gains).toHaveAttribute("aria-label", "Realized gains, +$3,694.00, 16 trades");
    // The original period filter drives the bridge; changing it morphs the existing bars.
    const period = page.getByRole("button", { name: "7 days", exact: true });
    // Starting equity has the same normalized height in both cropped domains. Gains change
    // height with the period, so their samples verify the morph rather than chart resizing.
    const bar = (await chart.locator('rect[data-movement="gains"]').elementHandle())!;
    // Start on the data update: the period request may take several frames before Rust answers.
    const gainControl = (await gains.elementHandle())!;
    const recording = await period.evaluateHandle(
      (button, { bar, gainControl }) => ({
        samples: new Promise<number[]>((resolve) => {
          const initial = gainControl.getAttribute("aria-label");
          button.addEventListener(
            "click",
            async () => {
              while (gainControl.getAttribute("aria-label") === initial)
                await new Promise(requestAnimationFrame);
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
      { bar, gainControl },
    );
    await period.click();
    const samples = await recording.evaluate((recording) => recording.samples);
    await recording.dispose();
    await bar.dispose();
    await gainControl.dispose();
    if (!isMobile)
      expect(new Set(samples.map((height) => height.toFixed(2))).size).toBeGreaterThan(2);
    else expect(Math.max(...samples.slice(4)) - Math.min(...samples.slice(4))).toBeLessThan(0.01);
    await expect(gains).toHaveAttribute("aria-label", "Realized gains, +$1,762.00, 7 trades");
    for (const period of ["All time", "30 days", "7 days", "30 days"]) {
      await page.getByRole("button", { name: period, exact: true }).click();
    }
    await panel.scrollIntoViewIfNeeded();
    await expect(chart.getByText("+$3.7K", { exact: true })).toBeVisible();
    await expect(gains).toHaveAttribute("aria-label", "Realized gains, +$3,694.00, 16 trades");

    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const unit of ["% of start", "USD"]) {
        await panel.getByRole("button", { name: unit, exact: true }).click();
        await expect
          .poll(() =>
            chart.locator("[data-axis-labels] text").evaluateAll((labels) =>
              labels.every((label) => {
                const svg = (label as SVGGraphicsElement).ownerSVGElement!.getBoundingClientRect();
                const bounds = label.getBoundingClientRect();
                return bounds.left >= svg.left && bounds.right <= svg.right;
              }),
            ),
          )
          .toBe(true);
      }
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
    await panel.getByRole("heading", { name: "Equity change", exact: true }).click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Mount with reduced motion before capturing, so a running digit wheel is not photographed midway.
    await page.reload();
    await panel.scrollIntoViewIfNeeded();
    await unrealized.click();
    await expect(chart.getByText("+$1.2K", { exact: true })).toHaveCSS("opacity", "1");
    await fees.click();
    await expect(chart.getByText("-$138.9", { exact: true })).toHaveCSS("opacity", "1");
    await gains.click();
    await expect(
      panel
        .getByRole("button", { name: /^Inspect .* Realized gains$/ })
        .first()
        .locator(".."),
    ).toHaveCSS("opacity", "1");
    await testInfo.attach("equity-waterfall-dark", {
      body: await panel.screenshot(),
      contentType: "image/png",
    });
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "light";
      document.documentElement.dataset.accent = "blue";
    });
    await testInfo.attach("equity-waterfall-light", {
      body: await panel.screenshot(),
      contentType: "image/png",
    });
    await panel.getByRole("button", { name: "% of start", exact: true }).click();
    await testInfo.attach("equity-waterfall-percent-light", {
      body: await panel.screenshot(),
      contentType: "image/png",
    });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await testInfo.attach("equity-waterfall-percent-dark", {
      body: await panel.screenshot(),
      contentType: "image/png",
    });
    await panel.getByRole("button", { name: "USD", exact: true }).click();
    if (!isMobile) {
      await losses.hover();
      await expect(panel.locator('rect[data-movement="gains"]')).toHaveCSS("opacity", "0.28");
      await expect(panel.getByRole("region", { name: "Realized losses details" })).toBeVisible();
      await testInfo.attach("equity-waterfall-loss-hover", {
        body: await panel.screenshot(),
        contentType: "image/png",
      });
    }
  },
);

test("Equity waterfall contains zero and negative bridges without inventing contributions", async ({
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
  await page.route(source, (route) =>
    fulfillPortfolio(route, { json: { ...fixture, trades: [] } }),
  );
  await page.goto("/dashboard/portfolio");
  const panel = page.getByRole("region", { name: "Equity change", exact: true });
  const movements = panel.getByRole("radiogroup", { name: "Equity movements" });
  await expect(panel.getByText("No gross realized gains", { exact: true })).toBeVisible();
  await expect(panel.getByText("No net equity change", { exact: true })).toBeVisible();
  for (const name of [
    /^Realized gains/,
    /^Realized losses/,
    /^Unrealized change/,
    /^Trading fees/,
  ]) {
    await movements.getByRole("radio", { name }).click();
    await expect(panel.getByText("No contributions in this period", { exact: true })).toBeVisible();
  }
  await expect(panel.getByRole("table").getByRole("row")).toHaveCount(7);
  await expect(panel.getByRole("button", { name: /^Inspect/ })).toHaveCount(0);
  await panel.getByRole("button", { name: "% of start", exact: true }).click();
  await expect(
    panel.getByRole("region", { name: "Trading fees details" }).getByText("0.00%", { exact: true }),
  ).toHaveCount(1);
  await page.unroute(source);
  await page.route(source, (route) =>
    fulfillPortfolio(route, {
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
  await movements.getByRole("radio", { name: /^Ending equity/ }).click();
  await expect(panel.getByRole("status")).toHaveText("Ending equity. $24,898.00. 2 components.");
  await expect(panel.getByText("No gross realized gains", { exact: true })).toBeVisible();
  await expect(panel.getByText("Unavailable when equity declines", { exact: true })).toBeVisible();

  await expect(panel.getByRole("region", { name: "Ending equity details" })).toContainText(
    "Cash balance",
  );
  await movements.getByRole("radio", { name: /^Realized losses/ }).click();
  await expect(
    panel.getByRole("button", { name: "Inspect DEMO-099 Realized losses" }),
  ).toBeVisible();
  await panel.getByRole("button", { name: "% of start", exact: true }).click();
  await expect(panel.getByRole("img").getByText("-0.40%", { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      panel.locator("svg rect[data-total]").evaluateAll((bars) =>
        bars.every((bar) => {
          const { y, height } = (bar as SVGGraphicsElement).getBBox();
          const chartHeight = (bar as SVGGraphicsElement).ownerSVGElement!.viewBox.baseVal.height;
          return (
            Number.isFinite(y) &&
            Number.isFinite(height) &&
            y >= 0 &&
            height >= 0 &&
            y + height <= chartHeight
          );
        }),
      ),
    )
    .toBe(true);
  expect(await fitsViewport(page)).toBe(true);
  await testInfo.attach("equity-waterfall-negative", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });

  // Nonpositive equity needs liquidation rules outside this demo: reject the source, do not draw it.
  await page.unroute(source);
  await page.route(source, (route) =>
    fulfillPortfolio(route, {
      json: {
        ...fixture,
        initialBalanceCents: 10000,
        trades: [{ ...loss, entryDate: "2026-09-29", exit: { ...loss.exit, date: "2026-10-01" } }],
        points: fixture.points.map((point: { date: string; prices: Record<string, number> }) => ({
          ...point,
          prices: { ...point.prices, BTC: point.date < "2026-10-01" ? 100000 : 90000 },
        })),
      },
    }),
  );
  await page.reload();
  await expect(page.getByText("Portfolio unavailable", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry loading", exact: true })).toBeVisible();
  await expect(panel).toHaveCount(0);
});
