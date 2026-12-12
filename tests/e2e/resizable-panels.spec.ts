import type { Page } from "@playwright/test";
import { API_ERRORS } from "../../packages/api-client/src/generated/contract";
import {
  evaluateAlerts,
  expect,
  fitsViewport,
  hydrated,
  openTerminal,
  PHONE,
  shiftSeen,
  signUp,
  test,
  watchShift,
} from "./fixtures";

// What `lib/panes.ts` promises, stated apart from it so a change there has to be meant.
const SIDEBAR = { min: 200, max: 360, initial: 239, collapsed: 67 };
const TOOLS = { min: 320, max: 720, initial: 416, collapsed: 28 };
const CHART = { min: 320 };

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Dashboard" });
// A collapsed panel is out of the accessibility tree, so it is found by its attribute.
const tools = (page: Page) => page.locator('aside[aria-label="Tools"]');
const plot = (page: Page) => page.getByRole("figure").locator("canvas").first();
const sidebarDivider = (page: Page) => page.getByRole("separator", { name: "Sidebar" });
const toolsDivider = (page: Page) => page.getByRole("separator", { name: "Chart" });
const box = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!;

// Each journey loads the terminal several times.
test.describe.configure({ timeout: 90_000 });

/** Waits for a pane's width, which springs. */
const width = (page: Page, id: "sidebar" | "tools" | "chart") =>
  page.evaluate((pane) => document.getElementById(pane)!.getBoundingClientRect().width, id);
const expectWidth = (page: Page, id: "sidebar" | "tools" | "chart", expected: number) =>
  expect.poll(() => width(page, id)).toBe(expected);

const paneCookie = async (page: Page, name: string) =>
  (await page.context().cookies()).find((cookie) => cookie.name === name)?.value;

async function setPanes(page: Page, baseURL: string | undefined, panes: Record<string, string>) {
  await page
    .context()
    .addCookies(
      Object.entries(panes).map(([name, value]) => ({ name, value, url: baseURL ?? "" })),
    );
}

/** Opens a section and waits for its first reads, which leaving it would abort, unless `held`. */
async function open(page: Page, path = "/dashboard/terminal", held = false) {
  const reads = ["/api/alerts/changes", "/api/notifications"].map((read) =>
    page.waitForEvent("requestfinished", (request) => new URL(request.url()).pathname === read),
  );
  if (held) for (const read of reads) read.catch(() => {});
  if (path === "/dashboard/terminal") await openTerminal(page);
  else {
    await page.goto(path);
    await hydrated(page);
  }
  if (!held) await Promise.all(reads);
}

/** Drags a divider by `dx`, pausing before the release so it is not a flick. */
async function drag(page: Page, divider: ReturnType<Page["locator"]>, dx: number, y = 300) {
  // A drag starts from where a spring is, and a pane is drawn in whole pixels: one that shows the
  // width it heads for can still be moving, or past it, such as 27.4 on the way to 28, and the drag
  // then ends a pixel short. The panels hand a pane back to CSS (`data-free` goes) once it rests.
  await expect(page.locator('[data-slot="resizable-panel"][data-free]')).toHaveCount(0);
  const { x } = await box(divider);
  await page.mouse.move(x + 0.5, y);
  await page.mouse.down();
  await page.mouse.move(x + 0.5 + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + 0.5 + dx, y, { steps: 4 });
  await page.waitForTimeout(150);
  await page.mouse.up();
}

/** Whether a canvas has exactly the pixels it is shown with, and something drawn on it. */
const canvases = (page: Page) =>
  page.getByRole("figure").evaluate((figure) => {
    const all = [...figure.querySelectorAll<HTMLCanvasElement>("canvas")];
    const base = all[0]!;
    const pixels = base.getContext("2d")!.getImageData(0, 0, base.width, base.height).data;
    const host = base.parentElement!.getBoundingClientRect();
    return {
      sharp: all.every((canvas) => {
        const shown = canvas.getBoundingClientRect();
        return (
          Math.abs(shown.width * devicePixelRatio - canvas.width) < 0.01 &&
          Math.abs(shown.width - host.width) < 1
        );
      }),
      drawn: pixels.some((value) => value !== 0),
    };
  });

test("dividers resize the sidebar and the tools by dragging, within limits, and persist", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "panes");
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  // Today's layout is the default: 15rem with the divider, and 26rem of tools.
  expect(await width(page, "sidebar")).toBe(SIDEBAR.initial);
  expect(await width(page, "tools")).toBe(TOOLS.initial);

  // The drag crosses the chart's canvas.
  await drag(page, toolsDivider(page), -120);
  await expectWidth(page, "tools", 536);
  expect(await canvases(page)).toEqual({ sharp: true, drawn: true });
  await drag(page, sidebarDivider(page), 60);
  await expectWidth(page, "sidebar", 299);
  // The sidebar takes its room from the chart, never from the tools.
  expect(await width(page, "tools")).toBe(536);
  expect(await paneCookie(page, "dexera_tools")).toBe("expanded.536");
  expect(await paneCookie(page, "dexera_sidebar")).toBe("expanded.299");

  // Past a limit the divider gives a little, then returns to it.
  await drag(page, toolsDivider(page), -500);
  await expectWidth(page, "tools", TOOLS.max);
  await drag(page, sidebarDivider(page), 300);
  await expectWidth(page, "sidebar", SIDEBAR.max);
  expect(await width(page, "chart")).toBe(1440 - 360 - 1 - 720 - 1);

  // The sidebar is the same on every section, after a client navigation and a reload.
  await sidebar(page).getByRole("link", { name: "Portfolio" }).click();
  await expect(page).toHaveURL(/\/dashboard\/portfolio/);
  expect(await width(page, "sidebar")).toBe(SIDEBAR.max);
  await drag(page, sidebarDivider(page), -100);
  await expectWidth(page, "sidebar", 260);
  await sidebar(page).getByRole("link", { name: "Terminal" }).click();
  await expect(plot(page)).toBeVisible();
  expect(await width(page, "sidebar")).toBe(260);
  expect(await width(page, "tools")).toBe(TOOLS.max);
  for (const path of ["/dashboard/settings", "/dashboard/portfolio", "/dashboard/terminal"]) {
    await open(page, path);
    expect(await width(page, "sidebar")).toBe(260);
  }
  expect(await width(page, "tools")).toBe(TOOLS.max);

  // A double-click returns to the default, not to what was saved.
  await toolsDivider(page).dblclick();
  await expectWidth(page, "tools", TOOLS.initial);
  await expect.poll(() => paneCookie(page, "dexera_tools")).toBe("expanded.416");
  await sidebarDivider(page).dblclick();
  await expectWidth(page, "sidebar", SIDEBAR.initial);
});

test("dividers work from the keyboard and say where they are", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "keys");
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const divider = toolsDivider(page);
  await expect(divider).toHaveAttribute("aria-valuetext", "65%");
  await divider.focus();
  await page.keyboard.press("ArrowLeft");
  await expectWidth(page, "tools", 432);
  await page.keyboard.press("Shift+ArrowLeft");
  await expectWidth(page, "tools", 496);
  await page.keyboard.press("End");
  await expectWidth(page, "tools", TOOLS.min);
  await page.keyboard.press("Home");
  await expectWidth(page, "tools", TOOLS.max);
  await expect.poll(() => paneCookie(page, "dexera_tools")).toBe("expanded.720");
  // Enter hides and shows; the arrow walks back out at the minimum.
  await page.keyboard.press("Enter");
  await expectWidth(page, "tools", TOOLS.collapsed);
  await expect(divider).toHaveAttribute("aria-valuetext", "Tools hidden, press Enter to show");
  await expect(page.getByRole("tab", { name: "Alerts" })).toBeHidden();
  await page.keyboard.press("Enter");
  await expectWidth(page, "tools", TOOLS.max);
  await page.keyboard.press("End");
  await expectWidth(page, "tools", TOOLS.min);
  await page.keyboard.press("ArrowRight");
  await expectWidth(page, "tools", TOOLS.collapsed);
  await page.keyboard.press("ArrowLeft");
  await expectWidth(page, "tools", TOOLS.min);
  await expect(divider).toBeFocused();

  // Escape during a drag puts the divider back.
  const { x } = await box(divider);
  await page.mouse.move(x + 0.5, 300);
  await page.mouse.down();
  await page.mouse.move(x + 0.5 - 150, 300, { steps: 5 });
  await expectWidth(page, "tools", 470);
  await page.keyboard.press("Escape");
  await expectWidth(page, "tools", TOOLS.min);
  await page.mouse.up();
  await expectWidth(page, "tools", TOOLS.min);

  // The sidebar's divider and its button are one mechanism.
  await sidebarDivider(page).focus();
  await page.keyboard.press("Enter");
  await expectWidth(page, "sidebar", SIDEBAR.collapsed);
  await expect(sidebarDivider(page)).toHaveAttribute(
    "aria-valuetext",
    "Sidebar collapsed, press Enter to expand",
  );
  const expand = sidebar(page).getByRole("button", { name: "Expand sidebar" });
  await expand.focus();
  await page.keyboard.press("Enter");
  await expectWidth(page, "sidebar", SIDEBAR.initial);
  await expect(sidebar(page).getByRole("button", { name: "Collapse sidebar" })).toBeFocused();
});

test("panes collapse by dragging, restore where they were, and the first paint has the layout", async ({
  page,
  baseURL,
  browser,
}) => {
  await signUp(page.request, baseURL, "fold");
  await page.setViewportSize({ width: 1440, height: 900 });
  await setPanes(page, baseURL, { dexera_sidebar: "expanded.280", dexera_tools: "expanded.500" });
  await open(page);
  expect(await width(page, "sidebar")).toBe(280);
  expect(await width(page, "tools")).toBe(500);

  // Dragging below half the minimum collapses to the icon rail, which shows before the release.
  const { x } = await box(sidebarDivider(page));
  await page.mouse.move(x + 0.5, 300);
  await page.mouse.down();
  await page.mouse.move(60, 300, { steps: 8 });
  await expect(sidebar(page).getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await page.mouse.up();
  await expectWidth(page, "sidebar", SIDEBAR.collapsed);
  await drag(page, toolsDivider(page), 420);
  await expectWidth(page, "tools", TOOLS.collapsed);
  expect(await paneCookie(page, "dexera_sidebar")).toBe("collapsed.280");
  expect(await paneCookie(page, "dexera_tools")).toBe("collapsed.500");

  // The server's own HTML has that layout, before any script.
  const still = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    viewport: { width: 1440, height: 900 },
    storageState: await page.context().storageState(),
  });
  const served = await still.newPage();
  await served.goto("/dashboard/terminal");
  expect((await box(served.locator("#sidebar"))).width).toBe(67);
  expect((await box(served.locator("#tools"))).width).toBe(28);
  await still.close();

  // Nothing moves as the page arrives and hydrates.
  await watchShift(page);
  for (const [tools, size] of [
    ["expanded.640", 640],
    ["collapsed.500", 28],
  ] as const) {
    await setPanes(page, baseURL, { dexera_tools: tools });
    await open(page);
    expect(await width(page, "sidebar")).toBe(SIDEBAR.collapsed);
    expect(await width(page, "tools")).toBe(size);
    expect(await shiftSeen(page)).toBeLessThan(0.02);
  }

  // A press on the tools' edge brings them back as wide as they were; the button does the sidebar.
  const strip = await box(page.locator("#tools"));
  await page.mouse.click(strip.x + 14, 450);
  await expectWidth(page, "tools", 500);
  await sidebar(page).getByRole("button", { name: "Expand sidebar" }).click();
  await expectWidth(page, "sidebar", 280);
  // A drag out of the rail opens it under the pointer.
  await sidebar(page).getByRole("button", { name: "Collapse sidebar" }).click();
  await expectWidth(page, "sidebar", SIDEBAR.collapsed);
  await drag(page, sidebarDivider(page), 183);
  await expectWidth(page, "sidebar", 250);
  await drag(page, toolsDivider(page), 420);
  await expectWidth(page, "tools", TOOLS.collapsed);
  await drag(page, toolsDivider(page), -332);
  await expectWidth(page, "tools", 360);
});

test("corrupt, out of range or unwritable layouts fall back to sensible ones", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "corrupt");
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const value of ["", "wide", "expanded.NaN", "expanded.-50", "collapsed.300.5", "%E0%A4"]) {
    await setPanes(page, baseURL, { dexera_sidebar: value, dexera_tools: value });
    await open(page);
    expect(await width(page, "sidebar"), value).toBe(239);
    expect(await width(page, "tools"), value).toBe(416);
  }
  await setPanes(page, baseURL, { dexera_sidebar: "expanded.1", dexera_tools: "expanded.99999" });
  await open(page);
  expect(await width(page, "sidebar")).toBe(SIDEBAR.min);
  expect(await width(page, "tools")).toBe(TOOLS.max);
  await setPanes(page, baseURL, { dexera_sidebar: "", dexera_tools: "" });
  // Without cookies the layout still works, and lasts as long as the page.
  await page.addInitScript(() => {
    Object.defineProperty(document, "cookie", {
      get: () => "",
      set: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
  });
  await open(page);
  await drag(page, toolsDivider(page), -84);
  await expectWidth(page, "tools", 500);
  await sidebar(page).getByRole("link", { name: "Portfolio" }).click();
  await expect(page).toHaveURL(/\/dashboard\/portfolio/);
  await sidebar(page).getByRole("link", { name: "Terminal" }).click();
  await expect(plot(page)).toBeVisible();
  expect(await width(page, "tools")).toBe(500);
});

test("a window smaller than the layout squeezes it, and gives it back", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "squeeze");
  await setPanes(page, baseURL, { dexera_sidebar: "expanded.360", dexera_tools: "expanded.720" });
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page);
  expect(await width(page, "chart")).toBe(1600 - 361 - 721);
  for (const size of [1280, 1024, 901]) {
    await page.setViewportSize({ width: size, height: 900 });
    await expect.poll(() => width(page, "chart")).toBeGreaterThanOrEqual(CHART.min);
    expect(await width(page, "tools")).toBeGreaterThanOrEqual(TOOLS.min);
    expect(await width(page, "sidebar")).toBeGreaterThanOrEqual(SIDEBAR.min);
    const all = (await width(page, "sidebar")) + (await width(page, "chart"));
    expect(all + (await width(page, "tools")) + 2).toBe(size);
    expect(await fitsViewport(page)).toBe(true);
  }
  // Hiding and showing here keeps the width chosen in the larger window.
  await toolsDivider(page).focus();
  await page.keyboard.press("Enter");
  await expectWidth(page, "tools", TOOLS.collapsed);
  await page.keyboard.press("Enter");
  await expect.poll(() => paneCookie(page, "dexera_tools")).toBe("expanded.720");
  await page.setViewportSize({ width: 1600, height: 900 });
  await expectWidth(page, "tools", TOOLS.max);
  expect(await width(page, "sidebar")).toBe(SIDEBAR.max);

  // Loaded small, the layout fits from the first paint.
  await page.setViewportSize({ width: 901, height: 900 });
  await open(page);
  expect(await width(page, "chart")).toBeGreaterThanOrEqual(CHART.min);
  expect(await fitsViewport(page)).toBe(true);
  // A press that moves nothing changes nothing.
  const { x } = await box(toolsDivider(page));
  await page.mouse.click(x + 0.5, 300);
  expect(await paneCookie(page, "dexera_tools")).toBe("expanded.720");
});

test("nothing remounts, and drafts, scroll, the tab and the chart survive every layout change", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "survive");
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.getByRole("textbox", { name: /^Message Era about/ }).fill("An unsent question");
  await page.getByRole("tab", { name: "Alerts" }).click();
  // Scaled by hand, the chart keeps its prices until it is remounted.
  const canvas = await box(plot(page));
  await page.mouse.move(canvas.x + canvas.width - 20, canvas.y + 200);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width - 20, canvas.y + 260, { steps: 4 });
  await page.mouse.up();
  const auto = page.getByRole("button", { name: "Auto", exact: true });
  await expect(auto).toBeVisible();

  const reads: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/")) reads.push(pathname);
  });
  await page.evaluate(() => {
    for (const element of document.querySelectorAll("aside, main, canvas, [role='tabpanel']")) {
      (element as unknown as { kept: boolean }).kept = true;
    }
  });
  const kept = async () => {
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll("aside, main, canvas, [role='tabpanel']")].every(
          (element) => (element as unknown as { kept?: boolean }).kept,
        ),
      ),
    ).toBe(true);
    await expect(auto).toBeVisible();
    expect(await canvases(page)).toEqual({ sharp: true, drawn: true });
  };
  await drag(page, toolsDivider(page), -100);
  await expectWidth(page, "tools", 516);
  await kept();
  await toolsDivider(page).focus();
  await page.keyboard.press("Enter");
  await expectWidth(page, "tools", TOOLS.collapsed);
  await kept();
  // A collapsed panel still shows on a phone, usable, and collapsed again on the way back.
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(page.getByRole("tab", { name: "Alerts" })).toBeVisible();
  await page.getByRole("tab", { name: "Alerts" }).click();
  await expect(page.locator("#tools > *")).not.toHaveAttribute("inert");
  await expect(page.locator("#tools > *")).toHaveCSS("opacity", "1");
  await kept();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectWidth(page, "tools", TOOLS.collapsed);
  await expect(page.getByRole("tab", { name: "Alerts" })).toBeHidden();
  await kept();
  await toolsDivider(page).focus();
  await page.keyboard.press("Enter");
  await expectWidth(page, "tools", 516);
  await sidebar(page).getByRole("button", { name: "Collapse sidebar" }).click();
  await expectWidth(page, "sidebar", SIDEBAR.collapsed);
  await kept();
  await expect(page.getByRole("tab", { name: "Alerts" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Era" }).click();
  await expect(page.getByRole("textbox", { name: /^Message Era about/ })).toHaveText(
    "An unsent question",
  );
  // A wider chart may page older candles; nothing else was asked for, and no stream reopened.
  expect(reads.filter((path) => path !== "/api/market/candles")).toEqual([]);
});

test("a collapsed panel closes the watchlist's stream, and opening it follows it again", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "unseen");
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const prices = (url: string) => new URL(url).pathname === "/api/watchlists/stream";
  const opened: string[] = [];
  const closed: string[] = [];
  page.on("request", (request) => prices(request.url()) && opened.push(request.url()));
  for (const event of ["requestfailed", "requestfinished"] as const) {
    page.on(event as "requestfailed", (request) => {
      if (prices(request.url())) closed.push(request.url());
    });
  }
  await page.getByRole("button", { name: "Add market to Favorites", exact: true }).click();
  await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
  await expect(
    page.getByRole("tabpanel", { name: "Watchlist" }).getByText("Simulated prices"),
  ).toBeVisible();
  expect(opened.length).toBeGreaterThan(0);
  await toolsDivider(page).focus();
  await page.keyboard.press("Enter");
  await expectWidth(page, "tools", TOOLS.collapsed);
  await expect.poll(() => closed.length).toBe(opened.length);
  const before = opened.length;
  // Longer than the interval between its prices and the wait before it would be opened again.
  await page.waitForTimeout(6_000);
  expect(opened.length).toBe(before);
  await page.keyboard.press("Enter");
  await expect.poll(() => opened.length).toBeGreaterThan(before);
});

test("a failed favorite is told in a toast while the panel that would say it is collapsed", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "starred");
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
  await toolsDivider(page).focus();
  await page.keyboard.press("Enter");
  await expectWidth(page, "tools", TOOLS.collapsed);
  await page.route("**/api/watchlists", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 503, json: { error: API_ERRORS.watchlists_unavailable.error } })
      : route.continue(),
  );
  await page.getByRole("button", { name: "Add market to Favorites", exact: true }).click();
  await expect(
    page.getByRole("region", { name: /^Notifications/ }).getByRole("button", { name: "Reload" }),
  ).toBeVisible();
});

test("asking for less motion while the page is open stops the springs", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "calm");
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await toolsDivider(page).focus();
  await page.keyboard.press("Enter");
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  expect(await width(page, "tools")).toBe(TOOLS.collapsed);
});

test("the dividers leave the chart's gestures alone", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "gestures");
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  // The price axis takes a drag up to its last pixels but one, beside the divider.
  const canvas = await box(plot(page));
  const edge = canvas.x + canvas.width - 3;
  await page.mouse.move(edge, 300);
  await page.mouse.down();
  await page.mouse.move(edge, 360, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Auto", exact: true })).toBeVisible();
  expect(await width(page, "tools")).toBe(TOOLS.initial);
  // So it does beside the collapsed panel's edge, where the restore tab is.
  await page.getByRole("button", { name: "Auto", exact: true }).click();
  await toolsDivider(page).focus();
  await page.keyboard.press("Enter");
  await expectWidth(page, "tools", TOOLS.collapsed);
  const wide = await box(plot(page));
  await page.mouse.move(wide.x + wide.width - 3, 450);
  await page.mouse.down();
  await page.mouse.move(wide.x + wide.width - 3, 510, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Auto", exact: true })).toBeVisible();
  expect(await width(page, "tools")).toBe(TOOLS.collapsed);
  // Nor does a pan of the plot move a divider.
  await page.mouse.move(wide.x + 300, 400);
  await page.mouse.down();
  await page.mouse.move(wide.x + 700, 400, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Go to the latest price" })).toBeVisible();
  expect(await width(page, "sidebar")).toBe(SIDEBAR.initial);
});

test("drawings, the visible range and the price scale stay put through a resize", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "range");
  await page.setViewportSize({ width: 1920, height: 900 });
  // Wide enough that the market header keeps its height, and with it the plot.
  await open(page);
  const figure = page.getByRole("figure");
  const first = await box(plot(page));
  // A drawing, a view scrolled back so no live candle is in it, and prices scaled by hand.
  await figure.getByRole("button", { name: "Trend line", exact: true }).click();
  await page.mouse.move(first.x + first.width - 500, first.y + 250);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width - 350, first.y + 450, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await page.mouse.move(first.x + 300, first.y + 600);
  await page.mouse.down();
  await page.mouse.move(first.x + 480, first.y + 600, { steps: 6 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  const axis = first.x + first.width - 20;
  await page.mouse.move(axis, first.y + 200);
  await page.mouse.down();
  await page.mouse.move(axis, first.y + 230, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Auto", exact: true })).toBeVisible();
  await page.mouse.move(600, 5);
  await page.waitForTimeout(600);
  // The base canvas, measured from its right edge and without the volume, which scales to what is shown.
  const right = () =>
    plot(page).evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const context = canvas.getContext("2d")!;
      const { data } = context.getImageData(canvas.width - 340, 130, 270, 420);
      return [...data];
    });
  const before = await right();
  expect(new Set(before).size, "something is drawn there").toBeGreaterThan(10);
  for (const dx of [-140, 190]) {
    await drag(page, toolsDivider(page), dx);
    await page.mouse.move(600, 5);
    await page.waitForTimeout(800);
    const after = await right();
    const changed = after.filter((value, index) => Math.abs(value - before[index]!) > 24).length;
    expect(changed / before.length).toBeLessThan(0.001);
  }
  // The crosshair is where the pointer is, so its legend reads another candle than the newest.
  const now = await box(plot(page));
  const legend = () => figure.innerText();
  await page.mouse.move(now.x + now.width - 250, now.y + 300);
  await page.waitForTimeout(200);
  const there = await legend();
  await page.mouse.move(now.x + now.width - 400, now.y + 300);
  await expect.poll(legend).not.toBe(there);
});

test("skeletons, menus and dialogs fit the narrowest tools", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "narrow");
  await setPanes(page, baseURL, { dexera_sidebar: "expanded.200", dexera_tools: "expanded.320" });
  await page.setViewportSize({ width: 901, height: 800 });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/api\/(alerts\/changes|watchlists|notifications)(\?|$)/, async (route) => {
    await held;
    await route.continue();
  });
  await open(page, "/dashboard/terminal", true);
  const inside = () =>
    tools(page).evaluate((aside) => {
      const { left, right } = aside.getBoundingClientRect();
      return [...aside.querySelectorAll("[skullet-loading] *")]
        .filter((element) => element.checkVisibility() && element.getClientRects().length > 0)
        .every((element) => {
          const shown = element.getBoundingClientRect();
          return shown.left >= left - 0.5 && shown.right <= right + 0.5;
        });
    });
  for (const name of ["Watchlist", "Alerts"]) {
    await page.getByRole("tab", { name, exact: true }).click();
    await expect(
      page.getByRole("tabpanel", { name }).locator("[skullet-loading]").first(),
    ).toBeVisible();
    expect(await inside(), name).toBe(true);
  }
  release();
  const alerts = page.getByRole("tabpanel", { name: "Alerts" });
  const within = async (layer: ReturnType<Page["locator"]>) => {
    await expect(layer).toBeVisible();
    await expect
      .poll(async () => {
        const shown = await box(layer);
        return shown.x >= 0 && shown.x + shown.width <= 901;
      })
      .toBe(true);
  };
  await alerts.getByRole("button", { name: "New alert" }).first().click();
  await within(page.getByRole("dialog", { name: "New alert" }));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "New alert" })).toBeHidden();
  await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Watchlist" });
  await panel.getByRole("button", { name: "More actions" }).click();
  await within(page.getByRole("menu"));
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Era", exact: true }).click();
  await page.getByRole("button", { name: "Attach", exact: true }).click();
  await within(page.getByRole("menu"));
});

test("the tools work at every allowed width, and with reduced motion panes jump", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "widths");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const size of [TOOLS.min, TOOLS.initial, TOOLS.max]) {
    await setPanes(page, baseURL, { dexera_tools: `expanded.${size}` });
    await open(page);
    for (const name of ["Era", "Watchlist", "Chat", "Alerts"]) {
      await page.getByRole("tab", { name, exact: true }).click();
      const panel = page.getByRole("tabpanel", { name, exact: true });
      await expect(panel).toBeVisible();
      // Nothing is cut by the panel's edges, its tabs included.
      const cut = await tools(page).evaluate((aside) => {
        const { right } = aside.getBoundingClientRect();
        return [...aside.querySelectorAll("button, [role='textbox'], textarea, h2, h3")]
          .filter((element) => element.checkVisibility())
          .filter((element) => !element.closest("[aria-label='Suggested questions']"))
          .filter((element) => element.getBoundingClientRect().right > right + 0.5)
          .map((element) => element.outerHTML.slice(0, 80));
      });
      expect(cut, `${name} at ${size}px`).toEqual([]);
    }
  }
  // Without motion a pane is where it goes on the next frame.
  await toolsDivider(page).focus();
  await page.keyboard.press("Enter");
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  expect(await width(page, "tools")).toBe(TOOLS.collapsed);
});

test("a finger drags a divider on a wide touch screen", async ({ browser, page, baseURL }) => {
  await signUp(page.request, baseURL, "touch");
  const context = await browser.newContext({
    baseURL,
    hasTouch: true,
    viewport: { width: 1180, height: 820 },
    storageState: await page.context().storageState(),
  });
  const tablet = await context.newPage();
  await open(tablet);
  const client = await context.newCDPSession(tablet);
  // Off the line by more than a mouse would be, on the tools' side.
  const x = (await box(toolsDivider(tablet))).x + 8;
  const touch = (type: string, points: { x: number; y: number }[]) =>
    client.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: points });
  await touch("touchStart", [{ x, y: 400 }]);
  for (const dx of [10, 30, 50]) await touch("touchMove", [{ x: x - dx, y: 400 }]);
  await tablet.waitForTimeout(150);
  await touch("touchEnd", []);
  await expectWidth(tablet, "tools", 466);
  await context.close();
});

test("phones keep one column, whatever the saved layout", PHONE, async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "phone");
  await page.setViewportSize({ width: 412, height: 839 });
  await setPanes(page, baseURL, { dexera_sidebar: "expanded.360", dexera_tools: "collapsed.720" });
  await open(page);
  await expect(page.getByRole("separator", { name: "Chart" })).toHaveCount(0);
  await expect(sidebar(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
  const chart = await box(page.locator("#chart"));
  const panel = await box(tools(page));
  expect(chart.width).toBe(412);
  expect(panel.width).toBe(412);
  expect(panel.y).toBeGreaterThanOrEqual(chart.y + chart.height);
  await page.getByRole("tab", { name: "Chat" }).click();
  await expect(page.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
  expect(await fitsViewport(page)).toBe(true);
});

test("a hidden conversation keeps streaming and its place, and alerts still reach the person", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "hidden");
  await page.setViewportSize({ width: 1440, height: 600 });
  await open(page);
  const draft = page.getByRole("textbox", { name: /^Message Era about/ });
  const ready = page.getByRole("status").getByText(/^Answered/);
  await draft.fill("First question");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  // The reply finishes while its panel is hidden.
  await toolsDivider(page).focus();
  await page.keyboard.press("Enter");
  await expectWidth(page, "tools", TOOLS.collapsed);
  await expect(tools(page).locator('button[aria-label="Stop"]')).toHaveCount(0, {
    timeout: 20_000,
  });
  const created = await page.request.post("/api/alerts", {
    headers: { origin: new URL(baseURL ?? "").origin },
    data: {
      instrument: "BTC-PERP",
      metric: "price",
      condition: "above",
      level: 1,
      frequency: "once",
      message: "While hidden",
    },
  });
  expect(created.status()).toBe(201);
  await evaluateAlerts(page);
  await expect(
    page.getByRole("region", { name: /^Notifications/ }).getByText("While hidden"),
  ).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Enter");
  await expectWidth(page, "tools", TOOLS.initial);
  await expect(ready).toBeAttached();

  // Read back from the bottom, the log is where it was left.
  await draft.fill("Second question");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop" })).toBeHidden({ timeout: 20_000 });
  const viewport = page.getByRole("log");
  // The stream ends before its last words develop, and the log follows them until they have.
  await expect(viewport.getByText(/^Answered/)).toHaveCount(2, { timeout: 15_000 });
  await viewport.hover();
  await page.mouse.wheel(0, -80);
  const place = () =>
    tools(page).evaluate((aside) =>
      Math.max(...[...aside.querySelectorAll("*")].map((element) => element.scrollTop)),
    );
  await page.waitForTimeout(400);
  const before = await place();
  expect(before).toBeGreaterThan(0);
  await toolsDivider(page).focus();
  for (const width of [TOOLS.collapsed, TOOLS.initial]) {
    await page.keyboard.press("Enter");
    await expectWidth(page, "tools", width);
  }
  // Scroll positions are fractional, so a restored one can round to the next pixel.
  expect(Math.abs((await place()) - before)).toBeLessThanOrEqual(1);
});
