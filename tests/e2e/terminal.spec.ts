import type { Page } from "@playwright/test";
import { CHART_STORAGE_KEY } from "../../apps/web/src/features/terminal/chart-storage";
import {
  expect,
  fitsViewport,
  hydrated,
  openTerminal,
  PHONE,
  settled,
  signUp,
  test,
} from "./fixtures";

test("the dashboard requires sign in and returns to the page afterwards", async ({
  page,
  request,
  baseURL,
}) => {
  // Signed up in another context, so this page is still signed out.
  const account = await signUp(request, baseURL, "gate");
  await page.goto("/dashboard/terminal?instrument=ETH-PERP&interval=4h");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);
  await hydrated(page);
  await page.getByRole("button", { name: "Use your password instead" }).click();
  await page.getByRole("textbox", { name: "Username or email" }).fill(account.username);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/terminal/);
  await expect(page.getByRole("status").getByText("Live prices", { exact: true })).toBeVisible();

  // The old address and a bare /dashboard both end up in the right place.
  await page.goto("/sign-in");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard\/terminal/);
});

test(
  "signing out of the dashboard returns to sign in",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await signUp(page.request, baseURL, "leave");
    await openTerminal(page);
    if (testInfo.project.name.startsWith("mobile")) {
      await page
        .getByRole("button", { name: /^Account menu/ })
        .filter({ visible: true })
        .click();
    } else {
      await page
        .getByRole("complementary", { name: "Dashboard" })
        .getByRole("button", { name: /^Account menu/ })
        .click();
    }
    const revoked = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/auth/session" &&
        response.request().method() === "DELETE",
    );
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    expect((await revoked).status()).toBe(204);
    // A revoked stream can also send us to sign in, with a safe return path.
    await expect(page).toHaveURL((url) => url.pathname === "/login");
    await settled(page);
    await page.goto("/dashboard/terminal");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fterminal/);
  },
);

test(
  "the terminal charts simulated market data and streams live updates",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await signUp(page.request, baseURL, "chart");
    await openTerminal(page);
    await expect(page).toHaveURL(/instrument=BTC-PERP&interval=1h/);
    const price = page.locator("header p[data-value]");
    // The stream can report live a moment before the first ticker arrives.
    await expect(price).toHaveAttribute("data-value", /\d{2},\d{3}\.\d/);
    const first = await price.getAttribute("data-value");
    await expect(price).not.toHaveAttribute("data-value", first ?? "", {
      timeout: 5_000,
    });
    expect(await fitsViewport(page)).toBe(true);
    await testInfo.attach("terminal", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    const candles = page.waitForResponse(
      (response) =>
        response.url().includes("/api/market/candles") && response.url().includes("interval=15m"),
    );
    await page.getByRole("button", { name: "15m", exact: true }).click();
    expect((await candles).status()).toBe(200);
    await expect(page).toHaveURL(/interval=15m/);

    // The market button opens a search over every instrument, narrowed by type.
    await page.getByRole("button", { name: /^Market: BTC perpetual/ }).click();
    const search = page.getByRole("dialog", { name: "Market search" });
    await search.getByRole("radio", { name: "Spot", exact: true }).click();
    await expect(search.getByRole("option", { name: /BTC-USDC/ })).toBeVisible();
    await expect(search.getByRole("option", { name: /SOL-PERP/ })).toBeHidden();
    await search.getByRole("radio", { name: "All", exact: true }).click();
    await search.getByRole("combobox", { name: "Search markets" }).fill("solana perp");
    await search.getByRole("option", { name: /SOL-PERP/ }).click();
    await expect(search).toBeHidden();
    await expect(page).toHaveURL(/instrument=SOL-PERP/);
    await expect(page.getByRole("status").getByText("Live prices", { exact: true })).toBeVisible();

    await expect(
      page.getByRole("textbox", { name: "Message Era about SOL perpetual" }),
    ).toBeVisible();
  },
);

test(
  "the chart switches views, configures indicators, and keeps drawings across a reload",
  PHONE,
  async ({ page, baseURL, isMobile }, testInfo) => {
    await signUp(page.request, baseURL, "draw");
    await openTerminal(page);
    const figure = page.getByRole("figure");
    const plot = figure.getByRole("application");
    const stored = () =>
      page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), CHART_STORAGE_KEY);

    // The line view and an indicator in its own pane, picked by searching, both remembered.
    const line = figure.getByRole("button", { name: "Line", exact: true });
    await line.click();
    await expect(line).toHaveAttribute("aria-pressed", "true");
    await figure.getByRole("button", { name: "Indicators" }).click();
    const picker = page.getByRole("dialog", { name: "Indicators" });
    // The search field shows no shortcut hint.
    await expect(picker.locator("kbd")).toHaveCount(0);
    // The results scroll under the app's thin overlay bar rather than the platform's.
    const results = picker.getByRole("listbox", { name: "Indicators" });
    await expect(results.locator("..")).toHaveCSS("scrollbar-width", "none");
    // A description its row cuts short shows in full on hover.
    if (!isMobile) {
      const profile =
        "Volume traded at each price across the bars in view, with its point of control.";
      await picker.getByText(profile, { exact: true }).hover();
      await expect(page.getByRole("tooltip")).toContainText(profile);
      // Radix lets the pointer travel toward the tooltip, so leaving takes a few moves.
      await page.mouse.move(0, 0, { steps: 5 });
      await expect(page.getByRole("tooltip")).toHaveCount(0);
    }
    await picker.getByRole("combobox", { name: "Search indicators" }).fill("rsi");
    await picker.getByRole("option", { name: /Relative strength index/ }).click();
    await expect(picker).toBeHidden();
    await expect(figure.getByText("RSI 14", { exact: true })).toBeVisible();

    // Its settings come from the options it declares; a change applies at once.
    await figure.getByRole("button", { name: "RSI 14 settings" }).click();
    const length = page.getByRole("spinbutton", { name: "Length" });
    await length.fill("21");
    await expect(figure.getByText("RSI 21", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    // The panel fades out before the plot takes presses again.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Stored once the changes settle.
    await expect
      .poll(async () => (await stored()).settings?.indicators.at(-1))
      .toMatchObject({ type: "rsi", options: { length: 21 } });

    // A row's hover actions show over its values too, and stay shown between the two actions.
    // Touch has none: the settings panel holds them.
    if (!isMobile) {
      const hideRsi = figure.getByRole("button", { name: "Hide RSI 21" });
      const removeRsi = figure.getByRole("button", { name: "Remove RSI 21" });
      await hideRsi.locator("..").locator("span").last().hover();
      await expect(removeRsi).toHaveCSS("opacity", "1");
      const [hideBox, removeBox] = await Promise.all([
        hideRsi.boundingBox(),
        removeRsi.boundingBox(),
      ]);
      if (!hideBox || !removeBox) throw new Error("The legend's actions have no box.");
      await page.mouse.move(
        (hideBox.x + hideBox.width + removeBox.x) / 2,
        removeBox.y + removeBox.height / 2,
      );
      await expect(removeRsi).toHaveCSS("opacity", "1");
    }

    // A rectangle dragged on the plot; the tool returns to the cursor, and the drawing's toolbar
    // waits for a click on it.
    await plot.scrollIntoViewIfNeeded();
    const box = await plot.boundingBox();
    if (!box) throw new Error("The chart has no box.");
    await figure.getByRole("button", { name: "Rectangle", exact: true }).click();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, {
      steps: 6,
    });
    await page.mouse.up();
    const cursor = figure.getByRole("button", { name: "Cursor", exact: true });
    await expect(cursor).toHaveAttribute("aria-pressed", "true");
    // The toolbar's group names the tool; its buttons read generic labels.
    const drawingBar = figure.getByRole("toolbar", {
      name: "Rectangle actions",
    });
    const removeRectangle = drawingBar.getByRole("button", {
      name: "Remove",
      exact: true,
    });
    await expect(removeRectangle).toBeHidden();
    await expect.poll(async () => (await stored()).drawings?.["BTC-PERP"]).toHaveLength(1);

    // Clicking it brings up its floating toolbar, which opens its settings: here, an empty rectangle.
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
    await expect(removeRectangle).toBeVisible();
    await drawingBar.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("checkbox", { name: "Fill" }).click();
    await expect
      .poll(async () => (await stored()).drawings["BTC-PERP"]?.[0]?.options.fill)
      .toBe(false);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // The toolbar's color opens Arc's picker in place: a typed hex is the drawing's own color, and
    // a palette swatch is stored as its index, so it follows the theme.
    await drawingBar.getByRole("button", { name: "Color", exact: true }).click();
    const hexField = page.getByRole("textbox", { name: "Color in Hex" });
    // No contrast readout: a ratio against the background says nothing about a line on a chart.
    await expect(page.getByText("against background")).toHaveCount(0);
    await hexField.fill("#12ab34");
    await hexField.press("Enter");
    const color = async () => (await stored()).drawings["BTC-PERP"]?.[0]?.color;
    await expect.poll(color).toBe("#12AB34");
    await page.getByRole("listbox", { name: "Saved colors" }).getByRole("option").nth(1).click();
    await expect.poll(color).toBe(1);
    await page.getByRole("button", { name: "Done" }).click();
    await testInfo.attach("chart", {
      body: await figure.screenshot(),
      contentType: "image/png",
    });
    await expect(page.getByRole("button", { name: "Done" })).toHaveCount(0);

    // Hiding it puts its toolbar away; the toolbox shows every hidden drawing again.
    await drawingBar.getByRole("button", { name: "Hide", exact: true }).click();
    await expect(removeRectangle).toBeHidden();
    const hidden = async () => (await stored()).drawings["BTC-PERP"]?.[0]?.hidden;
    await expect.poll(hidden).toBe(true);
    await figure.getByRole("button", { name: "Show drawings" }).click();
    await expect.poll(hidden).toBeUndefined();

    // A category's arrow opens its other tools; the one picked takes the category's button.
    await figure.getByRole("button", { name: "Trend line", exact: true }).hover();
    await figure.getByRole("button", { name: "Lines tools" }).click();
    // One choice: the category's tools are radios, the shown one checked.
    await expect(page.getByRole("menuitemradio", { name: "Trend line" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.getByRole("menuitemradio", { name: "Horizontal line" }).click();
    await expect(
      figure.getByRole("button", { name: "Horizontal line", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(async () => (await stored()).settings.categoryTools)
      .toEqual({ Lines: "horizontal" });
    await page.keyboard.press("Escape");
    await expect(cursor).toHaveAttribute("aria-pressed", "true");

    // Dragging back in time shows the way back to the latest price.
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.6, {
      steps: 8,
    });
    await page.mouse.up();
    const latest = figure.getByRole("button", {
      name: "Go to the latest price",
    });
    await expect(latest).toBeVisible();
    await latest.click();
    await expect(latest).toBeHidden();

    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("status").getByText("Live prices", { exact: true })).toBeVisible();
    await expect(line).toHaveAttribute("aria-pressed", "true");
    await expect(figure.getByText("RSI 21", { exact: true })).toBeVisible();
    const remove = figure.getByRole("button", {
      name: "Remove all drawings",
      exact: true,
    });
    await expect(remove).not.toHaveAttribute("aria-disabled", "true");
    await remove.click();
    await expect(remove).toHaveAttribute("aria-disabled", "true");
    await expect.poll(async () => (await stored()).drawings["BTC-PERP"]).toBeUndefined();
  },
);

test("two terminal tabs keep each other's drawings", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "tabs");
  const other = await page.context().newPage();
  await openTerminal(other);
  await openTerminal(page);
  const stored = () =>
    other.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), CHART_STORAGE_KEY);
  // This tab draws; the other, open since before, then changes a setting.
  const figure = page.getByRole("figure");
  const plot = figure.getByRole("application");
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  if (!box) throw new Error("The chart has no box.");
  await figure.getByRole("button", { name: "Rectangle", exact: true }).click();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.45, {
    steps: 6,
  });
  await page.mouse.up();
  await expect.poll(async () => (await stored()).drawings?.["BTC-PERP"]?.length).toBe(1);
  await other
    .getByRole("figure")
    .getByRole("button", { name: /^Magnet/ })
    .click();
  await expect.poll(async () => (await stored()).settings?.magnet).toBe(true);
  expect((await stored()).drawings?.["BTC-PERP"]).toHaveLength(1);
  // This tab takes the setting in and keeps its drawing's undo step.
  await expect(figure.getByRole("button", { name: /^Magnet/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(figure.getByRole("button", { name: "Undo drawing" })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("presses that edit nothing leave the scale and the undo history as they were", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "press");
  await openTerminal(page);
  const figure = page.getByRole("figure");
  const plot = figure.getByRole("application");
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  if (!box) throw new Error("The chart has no box.");
  const at = (x: number, y: number) => ({
    x: box.x + box.width * x,
    y: box.y + box.height * y,
  });

  // A click on the price axis keeps the prices fitted to the view; a drag there takes over.
  const auto = figure.getByRole("button", { name: "Auto", exact: true });
  const axis = { x: box.x + box.width - 24, y: at(0, 0.4).y };
  await page.mouse.click(axis.x, axis.y);
  // The engine reports its view each frame, so two frames on the button would be showing.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(auto).toHaveCount(0);
  await page.mouse.move(axis.x, axis.y);
  await page.mouse.down();
  await page.mouse.move(axis.x, axis.y + 40, { steps: 5 });
  await page.mouse.up();
  await expect(auto).toBeVisible();
  await auto.click();
  await expect(auto).toBeHidden();

  // Undo while pressing a drawing undoes the drawing itself; the rest of the press moves nothing.
  await figure.getByRole("button", { name: "Rectangle", exact: true }).click();
  await page.mouse.move(at(0.3, 0.3).x, at(0.3, 0.3).y);
  await page.mouse.down();
  await page.mouse.move(at(0.5, 0.5).x, at(0.5, 0.5).y, { steps: 6 });
  await page.mouse.up();
  const drawings = () =>
    page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key) ?? "{}").drawings?.["BTC-PERP"]?.length ?? 0,
      CHART_STORAGE_KEY,
    );
  await expect.poll(drawings).toBe(1);
  const edge = at(0.3, 0.4);
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.keyboard.press("ControlOrMeta+z");
  await page.mouse.move(edge.x + 40, edge.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect.poll(drawings).toBe(0);
  await expect(figure.getByRole("button", { name: "Undo drawing" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  /** Sends touches through the browser's input path, where it decides what a swipe scrolls. */
  async function touchscreen(page: Page) {
    const cdp = await page.context().newCDPSession(page);
    // Chrome delivers touch moves with the next frame, so each touch waits for two before the next.
    return async (
      type: "touchStart" | "touchMove" | "touchEnd",
      points: { x: number; y: number; id: number }[],
    ) => {
      await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
    };
  }

  test("fingers joining a drawing's move pinch the chart, and the move stays one undo step", async ({
    page,
    baseURL,
  }) => {
    await signUp(page.request, baseURL, "pinch");
    await openTerminal(page);
    const figure = page.getByRole("figure");
    const plot = figure.getByRole("application");
    const anchors = () =>
      page.evaluate(
        (key) =>
          JSON.stringify(
            JSON.parse(localStorage.getItem(key) ?? "{}").drawings?.["BTC-PERP"]?.[0]?.anchors,
          ),
        CHART_STORAGE_KEY,
      );
    await plot.scrollIntoViewIfNeeded();
    const box = await plot.boundingBox();
    if (!box) throw new Error("The chart has no box.");
    const at = (x: number, y: number) => ({
      x: box.x + box.width * x,
      y: box.y + box.height * y,
    });
    const touch = await touchscreen(page);

    await figure.getByRole("button", { name: "Rectangle", exact: true }).click();
    await page.mouse.move(at(0.3, 0.3).x, at(0.3, 0.3).y);
    await page.mouse.down();
    await page.mouse.move(at(0.5, 0.5).x, at(0.5, 0.5).y, { steps: 6 });
    await page.mouse.up();
    await expect.poll(anchors).not.toBe(JSON.stringify(undefined));
    const drawn = await anchors();

    // One finger drags the rectangle by its edge, then a second joins and both lift.
    const edge = { ...at(0.3, 0.4), id: 1 };
    const moved = { ...at(0.38, 0.44), id: 1 };
    const other = { ...at(0.85, 0.85), id: 2 };
    await touch("touchStart", [edge]);
    for (let step = 1; step <= 4; step += 1) {
      const t = step / 4;
      await touch("touchMove", [
        {
          x: edge.x + (moved.x - edge.x) * t,
          y: edge.y + (moved.y - edge.y) * t,
          id: 1,
        },
      ]);
    }
    await touch("touchStart", [moved, other]);
    await touch("touchMove", [moved, { ...other, x: other.x - 40 }]);
    await touch("touchEnd", []);
    await expect.poll(anchors).not.toBe(drawn);

    // A finger resting on it while a pinch starts moves nothing, so leaves nothing to undo.
    await touch("touchStart", [moved]);
    await touch("touchStart", [moved, other]);
    await touch("touchMove", [moved, { ...other, x: other.x - 40 }]);
    await touch("touchEnd", []);

    // A third finger landing on it mid-pinch leaves the pinch to the first two and selects nothing.
    await page.keyboard.press("Escape");
    const toolbar = figure.getByRole("toolbar", { name: "Rectangle actions" });
    await expect(toolbar).toBeHidden();
    const third = { ...moved, id: 3 };
    const first = { ...at(0.6, 0.85), id: 1 };
    await touch("touchStart", [first]);
    await touch("touchStart", [first, other]);
    await touch("touchStart", [first, other, third]);
    await touch("touchMove", [first, { ...other, x: other.x - 40 }, third]);
    await touch("touchEnd", []);
    await expect(toolbar).toBeHidden();

    const undo = figure.getByRole("button", { name: "Undo drawing" });
    await undo.click();
    await expect.poll(anchors).toBe(drawn);
    await undo.click();
    await expect.poll(anchors).toBe(JSON.stringify(undefined));
    await expect(undo).toHaveAttribute("aria-disabled", "true");
  });

  test("an upward drag on the price axis scales the prices rather than scrolling the page", async ({
    page,
    baseURL,
  }) => {
    await signUp(page.request, baseURL, "axis");
    await openTerminal(page);
    const figure = page.getByRole("figure");
    const plot = figure.getByRole("application");
    await plot.scrollIntoViewIfNeeded();
    const box = await plot.boundingBox();
    if (!box) throw new Error("The chart has no box.");
    const touch = await touchscreen(page);
    const scrolled = await page.evaluate(() => window.scrollY);
    // The axis runs down the plot's right edge.
    const from = {
      x: box.x + box.width - 16,
      y: box.y + box.height * 0.6,
      id: 1,
    };
    await touch("touchStart", [from]);
    for (let step = 1; step <= 8; step += 1) {
      await touch("touchMove", [{ ...from, y: from.y - step * 15 }]);
    }
    await touch("touchEnd", []);
    await expect(figure.getByRole("button", { name: "Auto" })).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  });
});

test(
  "the assistant answers with cited evidence and declines signals",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    // Each working state is held for a moment before the next, so the whole exchange takes about
    // 30 seconds in CI, the default budget.
    test.setTimeout(90_000);
    const account = await signUp(page.request, baseURL, "assistant");
    await openTerminal(page, "?instrument=ETH-PERP&interval=1h");
    // The signed-in account sits in the sidebar (desktop) or the top bar (phones).
    await expect(
      page.getByRole("button", { name: /^Account menu/ }).filter({ visible: true }),
    ).toBeVisible();
    // Era greets an empty conversation, its avatar's eyes following the pointer.
    await expect(page.getByRole("heading", { name: "Hi, I'm Era" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Era" })).toBeVisible();
    // The plus puts account data into the text as a chip at the caret, and the caret returns
    // after it; picking it again takes it out.
    const draft = page.getByRole("textbox", {
      name: "Message Era about ETH perpetual",
    });
    const attach = async (item: string) => {
      await page.getByRole("button", { name: "Attach", exact: true }).click();
      await page.getByRole("menuitemcheckbox", { name: item }).click();
      await expect(page.getByRole("menu")).toBeHidden();
      await expect(draft).toBeFocused();
    };
    await draft.fill("Summarize the market for my");
    await attach("Latest trade");
    await expect(draft).toHaveText("Summarize the market for my Latest trade ");
    await attach("Portfolio");
    await page.keyboard.type("holdings");
    await expect(draft).toHaveText("Summarize the market for my Latest trade Portfolio holdings");
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Portfolio" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.keyboard.press("Escape");
    await attach("Latest trade");
    await expect(draft).toHaveText("Summarize the market for my Portfolio holdings");
    // Each source is read for a fraction of a second, too briefly to be sure of catching on
    // screen, so everything the status line names beside its label is recorded as it comes.
    const named = await page.evaluateHandle(() => {
      const seen: string[] = [];
      new MutationObserver(() => {
        for (const node of document.querySelectorAll(
          '[role="log"] [role="status"] [data-slot="ai-status-detail"]',
        )) {
          const text = node.textContent ?? "";
          if (!seen.includes(text)) seen.push(text);
        }
      }).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      return seen;
    });
    await page.keyboard.press("Enter");
    // The question keeps its chip in place; the composer empties.
    await expect(draft).toHaveText("");
    await expect(
      page.getByRole("log").getByText("Summarize the market for my Portfolio holdings"),
    ).toBeVisible();
    // The assistant reasons and gathers evidence before it answers, as a model with tools does,
    // and its avatar acts it out: thinking dots first.
    const avatar = page.getByRole("log").locator("li svg[data-state]").last();
    await expect(avatar).toHaveAttribute("data-state", "thinking");
    await expect(page.getByRole("button", { name: "Gathering evidence" })).toBeVisible();
    // The status line names what it is doing, then how long the answer took.
    const status = page.getByRole("log").getByRole("status");
    await expect(status).toHaveAttribute("data-state", "researching");
    await expect.poll(() => named.jsonValue()).toContain("Reading the last 48 1h candles");
    // While a reply streams, the send button is the Stop button.
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(status.getByText(/^Answered in \d+s$/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("button", { name: /^Thought for/ })).toBeVisible();
    // Three market sources and the attached portfolio, cited after them.
    await expect(page.getByRole("button", { name: "Checked 4 sources" })).toBeVisible();
    await expect(page.getByText("From what you attached:")).toBeVisible();
    await expect(
      page.getByText(/Connect a demo wallet to let me read your portfolio/),
    ).toBeVisible();
    // A finished reply winks, then comes to rest.
    await expect(avatar).toHaveAttribute("data-state", "idle", {
      timeout: 10_000,
    });
    // The person's messages carry their avatar.
    await expect(page.getByRole("log").getByRole("img", { name: account.username })).toBeVisible();
    // Each [n] is a compact marker; hovering it (tapping on phones) shows the source in a card.
    const reveal = (name: RegExp) => {
      const marker = page.getByRole("button", { name }).first();
      return testInfo.project.name.startsWith("mobile") ? marker.tap() : marker.hover();
    };
    await reveal(/^Source 1: ETH-PERP 1h candles, last 48/);
    await expect(page.getByRole("tooltip")).toContainText("ETH-PERP 1h candles, last 48");
    await reveal(/^Source 3:/);
    // The previous card may still be fading out beside the new one.
    await expect(page.getByRole("tooltip").filter({ hasText: "Simulated newswire" })).toBeVisible();
    await reveal(/^Source 4: Your portfolio/);
    await expect(page.getByRole("tooltip").filter({ hasText: "Simulated account" })).toBeVisible();

    await draft.fill("Should I buy now?");
    await page.keyboard.press("Enter");
    await expect(page.getByText("I can't tell you whether to buy or sell.")).toBeVisible({
      timeout: 15_000,
    });
    // The refusal is a state of its own, and only the latest reply speaks to screen readers.
    await expect(status).toHaveCount(1);
    await expect(status.getByText("Declined to give a trade signal")).toBeVisible();
    // Stop shows only while a reply streams.
    await expect(page.getByRole("button", { name: "Stop" })).toBeHidden();
    expect(await fitsViewport(page)).toBe(true);

    // A pick never lands inside a chip, even with the chip's label selected; where it goes
    // depends on how the browser settles that selection.
    await draft.click();
    await attach("Portfolio");
    const chips = draft.locator("[data-token]");
    await chips.evaluate((chip) => {
      const range = document.createRange();
      range.selectNodeContents(chip);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(range);
    });
    await attach("Open orders");
    await expect(chips).toHaveCount(2);
    await expect(chips.locator("[data-token]")).toHaveCount(0);
    for (const label of ["Portfolio", "Open orders"]) {
      await expect(chips.filter({ hasText: new RegExp(`^${label}$`) })).toHaveCount(1);
    }

    // A new conversation forgets every turn and the draft, and greets again; with nothing to
    // clear, it is off.
    const fresh = page.getByRole("button", { name: "New conversation" });
    await fresh.click();
    await expect(page.getByRole("heading", { name: "Hi, I'm Era" })).toBeVisible();
    await expect(chips).toHaveCount(0);
    await expect(draft).toHaveText("");
    await expect(page.getByText("I can't tell you whether to buy or sell.")).toBeHidden();
    await expect(fresh).toBeDisabled();
    // The suggestions stay above the composer.
    await expect(page.getByRole("button", { name: "Summarize the market" })).toBeVisible();
  },
);

/** Signs up, asks Era for a long reply in a short window and waits for it to finish. */
async function answered(page: Page, baseURL: string | undefined, prefix: string) {
  await signUp(page.request, baseURL, prefix);
  await page.setViewportSize({ width: 1440, height: 600 });
  await openTerminal(page);
  await page.getByRole("textbox", { name: /^Message Era about/ }).fill("Summarize the market");
  await page.keyboard.press("Enter");
  await expect(
    page
      .getByRole("log")
      .getByRole("status")
      .getByText(/^Answered/),
  ).toBeVisible({
    timeout: 15_000,
  });
}

for (const step of [10, 1]) {
  test(`a turn of the wheel up from the end of a reply stops the log following it, in ${step}px steps`, async ({
    page,
    baseURL,
  }) => {
    await answered(page, baseURL, "follow");
    const { left, after } = await page.getByRole("log").evaluate(async (log, step) => {
      const frames = (count: number) =>
        new Promise<void>((done) => {
          const next = (left: number) =>
            left ? requestAnimationFrame(() => next(left - 1)) : done();
          next(count);
        });
      // The log's scroll viewport is its child that scrolls.
      const viewport = [...log.querySelectorAll<HTMLElement>(":scope > *")].find((element) =>
        ["auto", "scroll"].includes(getComputedStyle(element).overflowY),
      )!;
      viewport.scrollTop = viewport.scrollHeight;
      await frames(2);
      // A wheel turn glides, so its first steps up are still near the end; a trackpad steps by a pixel.
      // A chunk then arrives.
      viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -80 }));
      for (let moved = 0; moved < 10; moved += step) {
        viewport.scrollTop -= step;
        await frames(1);
      }
      await frames(1);
      const left = viewport.scrollTop;
      const chunk = document.createElement("div");
      chunk.style.height = "200px";
      [...log.querySelectorAll("li")].at(-1)!.append(chunk);
      await frames(6);
      const after = viewport.scrollTop;
      chunk.remove();
      return { left, after };
    }, step);
    expect(after).toBe(left);
  });
}

test("the log follows again when a layout change brings its end into view", async ({
  page,
  baseURL,
}) => {
  await answered(page, baseURL, "refollow");
  const { after, end } = await page.getByRole("log").evaluate(async (log) => {
    const frames = (count: number) =>
      new Promise<void>((done) => {
        const next = (left: number) =>
          left ? requestAnimationFrame(() => next(left - 1)) : done();
        next(count);
      });
    const viewport = [...log.querySelectorAll<HTMLElement>(":scope > *")].find((element) =>
      ["auto", "scroll"].includes(getComputedStyle(element).overflowY),
    )!;
    const last = [...log.querySelectorAll("li")].at(-1)!;
    // Content at the end that later collapses, like a tool result folding away.
    const fold = document.createElement("div");
    fold.style.height = "300px";
    last.append(fold);
    await frames(2);
    viewport.scrollTop = viewport.scrollHeight;
    await frames(2);
    // Reading back stops following.
    viewport.scrollTop -= 300;
    await frames(2);
    // The fold collapses, so the end comes back within reach without a scroll.
    fold.style.height = "20px";
    await frames(2);
    const chunk = document.createElement("div");
    // Small enough to jump rather than glide.
    chunk.style.height = "40px";
    last.append(chunk);
    await frames(6);
    const after = viewport.scrollTop;
    const end = viewport.scrollHeight - viewport.clientHeight;
    chunk.remove();
    fold.remove();
    return { after, end };
  });
  expect(after).toBeCloseTo(end, 0);
});

test(
  "the dashboard opens on the terminal with section navigation",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await signUp(page.request, baseURL, "nav");
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/dashboard\/terminal/);
    await hydrated(page);
    if (testInfo.project.name.startsWith("mobile")) {
      await page.getByRole("button", { name: "Open navigation" }).click();
      const drawer = page.getByRole("dialog", { name: "Dashboard" });
      await expect(drawer.getByRole("link", { name: "Terminal" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await drawer.getByRole("link", { name: "Terminal" }).click();
      await expect(drawer).toBeHidden();
    } else {
      const sidebar = page.getByRole("complementary", { name: "Dashboard" });
      await expect(sidebar.getByRole("link", { name: "Terminal" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(sidebar.getByRole("button", { name: /^Account menu/ })).toBeVisible();
      // Collapsing persists across reloads through the preference cookie.
      await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
      await page.reload();
      await expect(sidebar.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
      await expect(sidebar.getByRole("link", { name: "Terminal" })).toBeVisible();
      await sidebar.getByRole("button", { name: "Expand sidebar" }).click();
    }
    expect(await fitsViewport(page)).toBe(true);
  },
);

test("terminal routes validate input, require a session and refuse cross-site requests", async ({
  page,
  baseURL,
}) => {
  const { request } = page;
  for (const path of [
    "/api/market/instruments",
    "/api/market/candles?instrument=BTC-PERP&interval=1h",
    "/api/market/stream?instrument=BTC-PERP&interval=1h",
  ]) {
    const signedOut = await request.get(path);
    expect(signedOut.status(), path).toBe(401);
    expect((await signedOut.json()).error.code).toBe("unauthenticated");
  }

  const question = {
    messages: [{ role: "user", content: "Hi" }],
    context: { instrument: "BTC-PERP", interval: "1h" },
  };
  const signedOut = await request.post("/api/assistant", {
    data: question,
    headers: { Origin: baseURL ?? "" },
  });
  expect(signedOut.status()).toBe(401);
  expect((await signedOut.json()).error.code).toBe("unauthenticated");
  const crossSite = await request.post("/api/assistant", {
    data: question,
    headers: { Origin: "https://evil.example" },
  });
  expect(crossSite.status()).toBe(403);

  // Signed in, malformed and unknown markets are refused. The browser sends the Secure
  // session cookie; Playwright's request client does not over local http.
  await signUp(request, baseURL, "routes");
  await page.goto("/login");
  const statuses = await page.evaluate(async () => {
    const status = async (path: string) => {
      const response = await fetch(path);
      return { status: response.status, body: await response.json() };
    };
    return {
      bad: await status("/api/market/candles?instrument=btc&interval=1h"),
      unknown: await status("/api/market/candles?instrument=XYZ-PERP&interval=1h"),
      instruments: await status("/api/market/instruments"),
    };
  });
  expect(statuses.bad.status).toBe(400);
  expect(statuses.unknown.status).toBe(404);
  expect(statuses.unknown.body.error.code).toBe("unknown_instrument");
  expect(statuses.instruments.status).toBe(200);
});

test(
  "a perpetual's header shows its contract statistics and a funding clock, and spot shows the day",
  PHONE,
  async ({ page, baseURL, isMobile }) => {
    await signUp(page.request, baseURL, "perpmetrics");
    await openTerminal(page);
    const header = page.locator("main header");
    const stat = (label: string) =>
      header.locator("dl > div", {
        has: page.locator("dt", { hasText: label }),
      });
    const value = (label: string) => stat(label).locator("dd");

    // A rate to four decimals, then the time to the payment, ticking each second.
    await expect(value("Funding")).toHaveText(/^[+-]?\d\.\d{4}%Next payment in \d{2}:\d{2}$/);
    const before = await value("Funding").textContent();
    await expect(value("Funding")).not.toHaveText(before ?? "", {
      timeout: 3_000,
    });
    await expect(value("Open interest")).toHaveText(/^\$[\d.]+[KMBT]?$/);
    await expect(value("24h volume")).toHaveText(/BTC$/);
    // The statistics stay one row, dropping those read least as the column narrows: a phone
    // keeps funding, open interest and volume, so the tool panel stays in view, and a column
    // under 48rem (a 1280px screen beside the tools) drops the oracle and maximum leverage.
    const price = /^[\d,]+\.\d$/;
    if (isMobile) {
      for (const label of ["Mark", "Oracle", "Max leverage", "24h range"]) {
        await expect(stat(label)).toBeHidden();
      }
    } else {
      for (const label of ["Oracle", "Max leverage"]) await expect(stat(label)).toBeHidden();
      await expect(stat("24h range")).toBeVisible();
      // One row: the bar is less than two statistics tall.
      const row = await header.locator("dl").boundingBox();
      const cell = await stat("Funding").boundingBox();
      expect(row?.height ?? 0).toBeLessThan((cell?.height ?? 0) * 2);
      // A wide column shows every statistic.
      await page.setViewportSize({ width: 1680, height: 900 });
      for (const label of ["Mark", "Oracle", "Max leverage", "24h range"]) {
        await expect(stat(label)).toBeVisible();
      }
      await expect(value("Mark")).toHaveText(price);
      await expect(value("Oracle")).toHaveText(price);
      await expect(value("Max leverage")).toHaveText("40x");
      await expect(value("24h range")).toHaveText(/^[\d,]+\.\d[\d,]+\.\d$/);
    }
    expect(await fitsViewport(page)).toBe(true);
    await expect(page.getByRole("tabpanel").first()).toBeInViewport({
      ratio: 0.05,
    });

    // A label explains its statistic; a tap opens it too.
    await stat("Funding").getByRole("button", { name: "Funding" }).click();
    await expect(page.getByRole("tooltip")).toContainText(/pay .* every hour: [+-]?[\d.]+% a year/);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    if (!isMobile) {
      await stat("Mark").getByRole("button", { name: "Mark" }).click();
      await expect(page.getByRole("tooltip")).toContainText(/(above|below) the oracle at/);
      await page.keyboard.press("Escape");
    }

    // A spot market has no contract statistics: its header shows the day alone.
    await page.getByRole("button", { name: /^Market: BTC perpetual/ }).click();
    const search = page.getByRole("dialog", { name: "Market search" });
    await search.getByRole("radio", { name: "Spot", exact: true }).click();
    await search.getByRole("option", { name: /BTC-USDC/ }).click();
    await expect(page).toHaveURL(/instrument=BTC-USDC/);
    await expect(header.locator("dt")).toHaveText(["24h range", "24h volume"]);
    await expect(value("24h range")).toHaveText(/^[\d,]+\.\d{2}[\d,]+\.\d{2}$/);
    expect(await fitsViewport(page)).toBe(true);
  },
);
