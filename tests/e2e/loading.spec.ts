import type { Page, Route } from "@playwright/test";
import { HOLD_MS } from "../../apps/web/src/components/loading/policy";
import {
  expect,
  hydrated,
  ingestContext,
  ingestNews,
  PHONE,
  shiftSeen,
  signUp,
  test,
  watchShift,
} from "./fixtures";
import { fixture, fulfillPortfolio, source } from "./portfolio-fixture";

const ALERTS = /\/api\/(alerts\/changes|notifications)(\?|$)/;
const CANDLES = /\/api\/market\/candles/;
const SHAPES = "skullet:shapes";

/**
 * Records, frame by frame, the most visible any skeleton (or placeholder value) was, and the
 * layout shift nobody caused.
 */
async function watch(page: Page) {
  await watchShift(page);
  await page.addInitScript(() => {
    const seen = { opacity: 0 };
    Object.assign(window, { __loading: seen });
    const visible = (element: Element) => {
      let opacity = 1;
      for (let node: Element | null = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden") return 0;
        opacity *= Number(style.opacity);
      }
      return element.getClientRects().length ? opacity : 0;
    };
    const frame = () => {
      for (const element of document.querySelectorAll("[skullet-layer], [skullet-bar]")) {
        seen.opacity = Math.max(seen.opacity, visible(element));
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

/**
 * Makes every wait a short one, however slow the machine: the timer that shows a skeleton after
 * its hold never ends by itself, and the hold of server HTML stops halfway. Whatever still shows
 * then was not held back.
 */
async function nothingIsLate(page: Page) {
  await page.addInitScript((hold) => {
    const wait = window.setTimeout.bind(window);
    window.setTimeout = ((run: () => void, ms = 0) =>
      wait(run, ms === hold ? 600_000 : ms)) as typeof window.setTimeout;
    const stop = () => {
      for (const skeleton of document.querySelectorAll("[skullet-loading]")) {
        for (const animation of skeleton.getAnimations()) {
          if (animation.playState === "paused") continue;
          animation.pause();
          animation.currentTime = 500;
        }
      }
    };
    new MutationObserver(stop).observe(document, { childList: true, subtree: true });
    const frame = () => {
      stop();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, HOLD_MS);
}

const seen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __loading: { opacity: number } }).__loading);

/** Holds a route until released. */
function gate() {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { opened, release };
}

const answer = (route: Route) => fulfillPortfolio(route, { json: fixture });
const skeletons = (page: Page) => page.locator("[skullet-loading]");

test(
  "a slow portfolio shows a skeleton that nothing can read or use, then swaps in place",
  PHONE,
  async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "loadslow");
    await watch(page);
    const held = gate();
    await page.route(source, async (route) => {
      await held.opened;
      await answer(route);
    });
    await page.goto("/dashboard/portfolio");
    await expect.poll(async () => (await seen(page)).opacity).toBeGreaterThan(0.9);
    await expect(page.getByRole("status").filter({ hasText: "Loading portfolio" })).toHaveCount(1);
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Performance" })).toHaveCount(0);
    const skeleton = main.locator("[skullet-loading]");
    await expect(skeleton).toHaveAttribute("aria-hidden", "true");
    await expect(skeleton).toHaveJSProperty("inert", true);
    await expect(skeleton).toHaveCSS("user-select", "none");
    // Filler only: no amount, date or count that could be taken for an account's.
    expect(await skeleton.evaluate((node) => node.textContent)).not.toMatch(/\d/);
    // Select all and copy reach nothing of it.
    expect(
      await page.evaluate(() => {
        getSelection()?.selectAllChildren(document.body);
        const text = getSelection()?.toString() ?? "";
        getSelection()?.removeAllRanges();
        return text;
      }),
    ).not.toContain("Filler");
    // Where the rows under the toolbar start and end; skeleton and content are different
    // elements, which the browser's own layout shift score cannot compare.
    const rows = (scope: string) =>
      page.evaluate((selector) => {
        const panel = document.querySelector(`${selector} section[class*="panel"]`);
        const outer = panel?.getBoundingClientRect();
        const inner = panel?.querySelector('[class*="metrics"]')?.getBoundingClientRect();
        return outer && inner ? [outer.left, outer.top, outer.width, inner.top, inner.bottom] : [];
      }, scope);
    const before = await rows("main [skullet-loading]");
    expect(before).toHaveLength(5);
    held.release();
    await expect(main.getByRole("heading", { name: "Performance" })).toBeVisible();
    await expect(skeletons(page)).toHaveCount(0);
    await page.waitForTimeout(500);
    const after = await rows("main");
    expect(after).toHaveLength(5);
    for (const [edge, value] of after.entries()) {
      expect(Math.abs(value - before[edge]!), `edge ${edge}`).toBeLessThanOrEqual(2);
    }
    expect(await shiftSeen(page)).toBeLessThan(0.02);
  },
);

test("a fast portfolio never shows a skeleton", PHONE, async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loadfast");
  await page.route(source, answer);
  await nothingIsLate(page);
  await watch(page);
  await page.goto("/dashboard/portfolio");
  await expect(page.getByRole("heading", { name: "Performance" })).toBeVisible();
  await page.waitForTimeout(400);
  expect((await seen(page)).opacity).toBeLessThan(0.2);
});

test("a failed portfolio shows its error and no skeleton", PHONE, async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loadfail");
  await page.route(source, (route) => route.fulfill({ status: 503, body: "Unavailable" }));
  await page.goto("/dashboard/portfolio");
  await expect(page.getByText("Portfolio unavailable")).toBeVisible();
  await expect(page.getByRole("main").locator("[skullet-loading]")).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText("Filler");
});

test("a refetch keeps the portfolio on screen", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loadkeep");
  const held = gate();
  let holding = false;
  await page.route(source, async (route) => {
    if (holding) await held.opened;
    await answer(route);
  });
  await page.goto("/dashboard/portfolio");
  const performance = page.getByRole("heading", { name: "Performance" });
  await expect(performance).toBeVisible();
  const before = await performance.elementHandle();
  holding = true;
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  await page.waitForTimeout(400);
  await expect(skeletons(page)).toHaveCount(0);
  expect(await before?.evaluate((node) => node.isConnected)).toBe(true);
  held.release();
});

test("the terminal holds its place while slow data arrives", PHONE, async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loadterm");
  await watch(page);
  const held = gate();
  await page.route(CANDLES, async (route) => {
    await held.opened;
    await route.continue();
  });
  await page.goto("/dashboard/terminal");
  const chart = page.getByRole("region", { name: /chart$/ });
  await expect(chart.locator("[skullet-loading]")).toHaveCount(1);
  const top = (await chart.boundingBox())?.y;
  await expect.poll(async () => (await seen(page)).opacity).toBeGreaterThan(0.9);
  await page.waitForTimeout(400);
  held.release();
  await expect(chart.locator("[skullet-loading]")).toHaveCount(0);
  await page.waitForTimeout(600);
  await expect(page.locator("header p[data-value]")).toHaveAttribute("data-value", /\d/);
  expect((await chart.boundingBox())?.y).toBe(top);
  expect(await shiftSeen(page)).toBeLessThan(0.02);
});

test("failed candles show the error, never the chart's skeleton", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loadcand");
  await page.route(CANDLES, (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: "market_data_unavailable", message: "Down" } },
    }),
  );
  await page.goto("/dashboard/terminal");
  const chart = page.getByRole("region", { name: /chart$/ });
  await expect(chart.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(chart.locator("[skullet-loading]")).toHaveCount(0);
});

test("loading, failed and empty notifications read differently", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loadnote");
  const held = gate();
  let failing = true;
  await page.route(ALERTS, async (route) => {
    await held.opened;
    if (failing) await route.fulfill({ status: 503, body: "Unavailable" });
    else await route.continue();
  });
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page
    .getByRole("button", { name: /^Account menu/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Notifications" }).click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await expect(panel.locator("[skullet-loading]")).toHaveCount(1);
  await expect(panel.getByText(/All clear|caught up/)).toHaveCount(0);
  held.release();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.locator("[skullet-loading]")).toHaveCount(0);
  await expect(panel.getByText("All clear")).toHaveCount(0);
  failing = false;
  await expect(panel.getByText("All clear")).toBeVisible({ timeout: 30_000 });
});

test("a slow room shows message skeletons over the log", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loadroom");
  const held = gate();
  await page.route(/\/api\/chat\/rooms\/[^/]+\/messages/, async (route) => {
    await held.opened;
    await route.continue();
  });
  const rooms = gate();
  await page.route(/\/api\/chat\/rooms$/, async (route) => {
    await rooms.opened;
    await route.continue();
  });
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page
    .getByRole("tab", { name: "Chat", exact: true })
    .or(page.getByRole("button", { name: "Chat", exact: true }))
    .first()
    .click();
  await page.getByRole("button", { name: "Choose a room" }).click();
  const search = page.getByRole("dialog", { name: "Rooms" });
  await expect(search.locator("[skullet-loading]")).toHaveCount(1);
  await expect(search.getByText("No rooms yet")).toHaveCount(0);
  rooms.release();
  await search.getByRole("option").first().click();
  const log = page.getByRole("log");
  await expect(log.locator("..").locator("..").locator("[skullet-loading]")).toHaveCount(1);
  // The log itself announces and holds nothing of the skeleton.
  await expect(log).not.toContainText("Filler");
  held.release();
  await expect(log.getByRole("listitem").first()).toBeVisible();
  await expect(log.locator("..").locator("..").locator("[skullet-loading]")).toHaveCount(0);
});

test("nothing an account saw is remembered, through sign-out and another account", async ({
  page,
  baseURL,
}) => {
  const SECRET = "Private words of the first account";
  // Catches a shape that is written and then removed, too.
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("skullet")) sessionStorage.__skulletWrote = "1";
      write.call(this, key, value);
    };
  });
  const nothingStored = async () => {
    const found = await page.evaluate(
      (key) => [localStorage.getItem(key), sessionStorage.__skulletWrote ?? null],
      SHAPES,
    );
    expect(found).toEqual([null, null]);
  };
  const account = () =>
    page.getByRole("button", { name: /^Account menu/ }).filter({ visible: true });
  await signUp(page.request, baseURL, "loadpriva");
  const created = await page.request.post("/api/alerts", {
    data: {
      instrument: "BTC-PERP",
      metric: "price",
      condition: "above",
      level: 9_000_000,
      frequency: "once",
      expires_at: null,
      message: SECRET,
    },
    headers: { Origin: new URL(baseURL ?? "").origin },
  });
  expect(created.ok(), await created.text()).toBe(true);
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  // Short lists: Skullet stores nothing as long as the portfolio, so that alone proves nothing.
  await page.getByRole("tab", { name: "Alerts" }).click();
  await expect(page.getByText(SECRET)).toBeVisible();
  await account().click();
  await page.getByRole("menuitem", { name: "Notifications" }).click();
  await expect(page.getByText("All clear")).toBeVisible();
  await page.waitForTimeout(600);
  await nothingStored();
  await page.keyboard.press("Escape");
  // Signing out loads sign in afresh, so nothing the signed-in pages held stays in memory.
  await account().click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.waitForTimeout(600);
  await nothingStored();
  // Another account in the same tab, opened by the router, with its lists held back.
  await signUp(page.request, baseURL, "loadother");
  const held = gate();
  await page.route(ALERTS, async (route) => {
    await held.opened;
    await route.continue();
  });
  await page.evaluate(() =>
    (window as unknown as { next: { router: { push(to: string): void } } }).next.router.push(
      "/dashboard/terminal",
    ),
  );
  await page.getByRole("tab", { name: "Alerts" }).click();
  const list = page.getByRole("tabpanel", { name: "Alerts" });
  await expect(list.locator("[skullet-loading]")).toHaveCount(1);
  // Drawn from the sample, not from anything remembered.
  await expect(list.locator("[skullet-snapshot]")).toBeEmpty();
  expect(await page.locator("body").innerHTML()).not.toContain(SECRET);
  held.release();
  await expect(list.getByText("No running alerts")).toBeVisible();
  await nothingStored();
});

const WATCHLISTS = /\/api\/watchlists$/;

test(
  "a slow watchlist shows a skeleton where its rows will be",
  PHONE,
  async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "loadwatch");
    const saved = await page.request.put("/api/watchlists", {
      headers: { Origin: new URL(baseURL!).origin },
      data: {
        revision: 0,
        lists: [{ id: "favorites", name: "Favorites", instruments: ["BTC-PERP", "ETH-PERP"] }],
      },
    });
    expect(saved.status()).toBe(200);
    const held = gate();
    await page.route(WATCHLISTS, async (route) => {
      await held.opened;
      await route.continue();
    });
    await page.goto("/dashboard/terminal");
    await hydrated(page);
    await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
    const panel = page.getByRole("tabpanel", { name: "Watchlist", exact: true });
    const skeleton = panel.locator("[skullet-loading]");
    await expect(skeleton).toHaveCount(1);
    await expect(panel.getByText("No markets in this list")).toHaveCount(0);
    expect(await skeleton.evaluate((node) => node.textContent)).not.toMatch(/\d/);
    const top = (name: string) =>
      panel
        .locator(`[class*="${name}"]`)
        .first()
        .evaluate((node) => node.getBoundingClientRect().top);
    const before = [await top("_toolbar"), await top("_symbol")];
    held.release();
    await expect(panel.getByRole("button", { name: "Open BTC perpetual chart" })).toBeVisible();
    await expect(skeleton).toHaveCount(0);
    await page.waitForTimeout(600);
    const after = [await top("_toolbar"), await top("_symbol")];
    for (const [index, value] of after.entries()) {
      expect(Math.abs(value - before[index]!)).toBeLessThanOrEqual(2);
    }
  },
);

test("a fast watchlist never shows a skeleton, and a failed one shows its error", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "loadlists");
  await page.goto("/dashboard/terminal");
  const panel = page.getByRole("tabpanel", { name: "Watchlist", exact: true });
  const tab = page.getByRole("tab", { name: "Watchlist", exact: true });
  await hydrated(page);
  await page.waitForLoadState("load");
  await tab.click();
  await expect(panel.getByText("No markets in this list")).toBeVisible();
  await expect(panel.locator("[skullet-loading]")).toHaveCount(0);
  let failing = true;
  await page.route(WATCHLISTS, (route) =>
    failing ? route.fulfill({ status: 503, body: "Unavailable" }) : route.continue(),
  );
  await page.reload();
  await hydrated(page);
  await tab.click();
  const reload = panel.getByRole("button", { name: "Reload watchlists" });
  await expect(reload).toBeVisible();
  await expect(panel.locator("[skullet-loading]")).toHaveCount(0);
  await expect(panel.getByText("No markets in this list")).toHaveCount(0);
  failing = false;
  await reload.click();
  await expect(panel.getByText("No markets in this list")).toBeVisible();
});

const VENUE = "**/api/market/logos/*";
const DRAWING =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M0 0h24v24H0z"/></svg>';

const drawing = (route: Route) => route.fulfill({ contentType: "image/svg+xml", body: DRAWING });

/** Records, frame by frame, everything each market's logo in a search was seen to show. */
async function watchLogos(page: Page) {
  await page.addInitScript(() => {
    const seen: Record<string, string[]> = {};
    const since: Record<string, number> = {};
    const held: Record<string, number> = {};
    Object.assign(window, { __logos: seen, __held: held });
    const name = (option: Element) =>
      option.querySelector("[data-source][data-state]")
        ? option.querySelector("strong")?.textContent
        : undefined;
    // Stamped as a logo is inserted rather than at its first frame, which can come late: the
    // hold measured from it is then never shorter than the real one.
    new MutationObserver(() => {
      for (const option of document.querySelectorAll('[role="option"]')) {
        const id = name(option);
        if (id) since[id] ??= performance.now();
      }
    }).observe(document, { childList: true, subtree: true });
    const frame = () => {
      for (const option of document.querySelectorAll('[role="option"]')) {
        const logo = option.querySelector("[data-source][data-state]");
        const id = name(option);
        const start = id && since[id];
        if (!logo || !id || start === undefined) continue;
        const image = logo.querySelector("img");
        const bar = logo.querySelector("[skullet-bar]")?.parentElement;
        const shows = [
          bar && Number(getComputedStyle(bar).opacity) > 0.2 && "skeleton",
          image && logo.getAttribute("data-state") === "shown" && "image",
          logo.textContent && "letters",
        ].filter(Boolean);
        seen[id] ??= [];
        // How long the skeleton held back.
        if (bar) held[id] ??= performance.now() - start;
        const now = shows.join("+");
        if (seen[id].at(-1) !== now) seen[id].push(now);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

/** Read once the recorder has run after whatever the page shows now, however slow its frames. */
const logosSeen = (page: Page) =>
  page.evaluate(async () => {
    for (let frames = 0; frames < 2; frames += 1) await new Promise(requestAnimationFrame);
    return (window as unknown as { __logos: Record<string, string[]> }).__logos;
  });

async function searchMarkets(page: Page) {
  await page.getByRole("button", { name: /^Market: BTC perpetual/ }).click();
  const search = page.getByRole("dialog", { name: "Market search" });
  await expect(search.getByRole("option", { name: /BTC-PERP/ })).toBeVisible();
  return (id: string) =>
    search.getByRole("option", { name: id }).locator("[data-source][data-state]");
}

test(
  "a slow logo shows a skeleton, then the logo in place, and never letters",
  PHONE,
  async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "logoslow");
    await watchLogos(page);
    const held = gate();
    await page.route(VENUE, async (route) => {
      await held.opened;
      await drawing(route);
    });
    await page.goto("/dashboard/terminal");
    await hydrated(page);
    const logo = await searchMarkets(page);
    const venue = logo("ETH-USDC");
    await venue.scrollIntoViewIfNeeded();
    const bar = venue.locator("[skullet-bar]");
    await expect(bar).toBeVisible();
    const over = await venue.evaluate((node) => {
      const shape = node.querySelector("[skullet-bar]")?.getBoundingClientRect();
      const circle = node.getBoundingClientRect();
      return [shape?.left === circle.left, shape?.top === circle.top, shape?.width, shape?.height];
    });
    expect(over).toEqual([true, true, 28, 28]);
    // The shared pulse, or a still shape for reduced motion.
    const reduced = await page.evaluate(
      () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    );
    expect(await bar.evaluate((node) => node.getAnimations().map((run) => run.startTime))).toEqual(
      reduced ? [] : [0],
    );
    const before = await venue.boundingBox();
    await expect.poll(async () => (await logosSeen(page))["ETH-USDC"] ?? []).toContain("skeleton");
    const holds = await page.evaluate(() =>
      Object.values((window as unknown as { __held: Record<string, number> }).__held),
    );
    expect(Math.min(...holds)).toBeGreaterThan(100);
    held.release();
    await expect(venue).toHaveAttribute("data-state", "shown");
    await expect(bar).toHaveCount(0);
    expect(await venue.boundingBox()).toEqual(before);
    const seen = (await logosSeen(page))["ETH-USDC"] ?? [];
    expect(seen.join(" ")).toMatch(/skeleton( skeleton\+image)? image$/);
    expect(seen.join(" ")).not.toContain("letters");
  },
);

test("a fast logo, and one that comes back, shows no skeleton and no letters", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "logofast");
  await nothingIsLate(page);
  await watchLogos(page);
  await page.route(VENUE, drawing);
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  let logo = await searchMarkets(page);
  await logo("ETH-USDC").scrollIntoViewIfNeeded();
  await expect(logo("ETH-USDC")).toHaveAttribute("data-state", "shown");
  await page.waitForTimeout(300);
  const all = Object.values(await logosSeen(page));
  expect(all).not.toHaveLength(0);
  for (const shows of all) expect(shows.join(" ")).not.toMatch(/skeleton|letters/);
  const input = page.getByRole("dialog", { name: "Market search" }).getByRole("combobox");
  await input.fill("zzzz");
  await expect(logo("ETH-USDC")).toHaveCount(0);
  await page.evaluate(() => {
    const seen = (window as unknown as { __logos: Record<string, string[]> }).__logos;
    for (const id of Object.keys(seen)) delete seen[id];
  });
  await input.fill("eth");
  logo = (id) => page.getByRole("option", { name: id }).locator("[data-source][data-state]");
  await expect(logo("ETH-USDC")).toHaveAttribute("data-state", "shown");
  await expect.poll(async () => (await logosSeen(page))["ETH-USDC"]).toBeDefined();
  expect((await logosSeen(page))["ETH-USDC"]).toEqual(["image"]);
});

test("a failed logo shows letters once, and is not asked for again at once", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "logofail");
  await watchLogos(page);
  const held = gate();
  let asked = 0;
  await page.route(VENUE, async (route) => {
    if (route.request().url().endsWith("/ETH-USDC")) asked += 1;
    await held.opened;
    await route.fulfill({ status: 503, json: {} });
  });
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  const logo = await searchMarkets(page);
  await logo("ETH-USDC").scrollIntoViewIfNeeded();
  await expect.poll(async () => (await logosSeen(page))["ETH-USDC"] ?? []).toContain("skeleton");
  held.release();
  await expect(logo("ETH-USDC")).toHaveText("ET");
  await expect(logo("ETH-USDC").locator("[skullet-bar]")).toHaveCount(0);
  const shows = (await logosSeen(page))["ETH-USDC"] ?? [];
  expect(shows.join(" ")).toMatch(/skeleton( skeleton\+letters)? letters$/);
  const input = page.getByRole("dialog", { name: "Market search" }).getByRole("combobox");
  await input.fill("zzzz");
  await expect(logo("ETH-USDC")).toHaveCount(0);
  await input.fill("eth");
  await expect(logo("ETH-USDC")).toHaveText("ET");
  expect(asked).toBe(1);
});

test("a logo that never comes becomes letters", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "logostall");
  await page.route(VENUE, () => new Promise<void>(() => {}));
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  const logo = await searchMarkets(page);
  const venue = logo("ETH-USDC");
  await venue.scrollIntoViewIfNeeded();
  await expect(venue.locator("[skullet-bar]")).toBeVisible();
  await expect(venue).toHaveText("ET", { timeout: 15_000 });
  await expect(venue.locator("[skullet-bar]")).toHaveCount(0);
});

test("logos under a skeleton follow on from it, with no second one drawn", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "logolist");
  const saved = await page.request.put("/api/watchlists", {
    headers: { Origin: new URL(baseURL!).origin },
    data: {
      revision: 0,
      lists: [{ id: "favorites", name: "Favorites", instruments: ["ETH-PERP", "ETH-USDC"] }],
    },
  });
  expect(saved.status()).toBe(200);
  const lists = gate();
  const logos = gate();
  await page.route(WATCHLISTS, async (route) => {
    await lists.opened;
    await route.continue();
  });
  await page.route(VENUE, async (route) => {
    await logos.opened;
    await drawing(route);
  });
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Watchlist", exact: true });
  await expect(panel.locator("[skullet-loading]")).toHaveCount(1);
  await page.waitForTimeout(400);
  lists.release();
  const row = panel.getByRole("button", { name: /^Open ETH \/ USDC|^Open ETH\/USDC/ });
  const bar = row.locator('[data-source="venue"] [skullet-bar]');
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(bar).toBeVisible();
  await expect(bar.locator("..")).toHaveAttribute("data-show", "continued");
  // Skullet would draw its own over pictures that are already being asked for.
  await expect(panel.locator("[skullet-rect]")).toHaveCount(0);
  await expect(panel.locator("[skullet-loading]")).toHaveCount(0);
  logos.release();
  await expect(bar).toHaveCount(0);
  await expect(row.locator("[data-source]")).toHaveAttribute("data-state", "shown");
});

test("a logo that came before hydration stays, and markets out of sight wait for nothing", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "logohydr");
  // The scripts come late, so the header's logo is there well before React.
  const scripts = gate();
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await scripts.opened;
    await route.continue();
  });
  await page.goto("/dashboard/terminal", { waitUntil: "commit" });
  const header = page
    .getByRole("button", { name: /^Market: BTC perpetual/ })
    .locator("[data-source][data-state]");
  const image = header.locator("img");
  await expect
    .poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0))
    .toBe(true);
  await expect(header).toHaveAttribute("data-state", "served");
  await expect(image).toHaveCSS("opacity", "1");
  const states = await header.evaluateHandle((node) => {
    const all: string[] = [];
    new MutationObserver(() => all.push(node.getAttribute("data-state") ?? "")).observe(node, {
      attributes: true,
      attributeFilter: ["data-state"],
    });
    return all;
  });
  scripts.release();
  await hydrated(page);
  await expect(header).toHaveAttribute("data-state", "shown");
  expect(await states.jsonValue()).not.toContain("waiting");
  // Every logo stalls: only rows in view have a skeleton, whatever the list holds.
  await page.route(VENUE, () => new Promise<void>(() => {}));
  await page.setViewportSize({ width: 1280, height: 420 });
  await searchMarkets(page);
  await page.waitForTimeout(500);
  const outside = await page.getByRole("dialog", { name: "Market search" }).evaluate((dialog) => {
    const box = dialog.getBoundingClientRect();
    return [...dialog.querySelectorAll("[data-source] [skullet-bar]")].filter((bar) => {
      const { top, bottom } = bar.getBoundingClientRect();
      return bottom < box.top || top > box.bottom;
    }).length;
  });
  expect(outside).toBe(0);
});

test("a debug link cannot show what a skeleton was measured from", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loaddebug");
  const held = gate();
  await page.route(source, () => held.opened);
  await page.goto("/dashboard/portfolio?skullet-debug");
  await expect(page.getByRole("main").locator("[skullet-loading]")).toHaveCount(1);
  await expect(page.locator("html")).not.toHaveAttribute("skullet-xray");
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.body.children].some((node) => node.shadowRoot?.querySelector(".panel")),
      ),
    )
    .toBe(false);
});

/** Opens the menu of a room the account just made. */
async function roomDialog(page: Page, baseURL: string | undefined, item: string) {
  const name = `Loading ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const made = await page.request.post("/api/chat/rooms", {
    data: { name },
    headers: { Origin: new URL(baseURL ?? "").origin },
  });
  expect(made.status()).toBe(201);
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("tab", { name: "Chat" }).click();
  const panel = page.getByRole("tabpanel", { name: "Chat" });
  await panel.getByRole("button", { name: /room/i }).first().click();
  const search = page.getByRole("dialog", { name: "Rooms" });
  await search.getByRole("combobox", { name: "Search rooms" }).fill(name);
  await search.getByRole("option", { name }).click();
  await panel.getByRole("button", { name: /^Room options/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
  return page.getByRole("dialog");
}

const ROOM_LISTS = /\/api\/chat\/rooms\/[^/]+\/(people|reports|audit)(\?|$)/;

test("a room's slow people show where they will be", PHONE, async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loadppl");
  const held = gate();
  await page.route(ROOM_LISTS, async (route) => {
    await held.opened;
    await route.continue();
  });
  const dialog = await roomDialog(page, baseURL, "People");
  const skeleton = dialog.locator("[skullet-loading]");
  await expect(skeleton).toHaveCSS("opacity", "1");
  expect(await skeleton.evaluate((node) => node.textContent)).not.toMatch(/\d/);
  // From the list's own top: the dialog is centered, so a shorter list moves it all.
  const places = () =>
    dialog.evaluate((node) => {
      const at = (name: string) => node.querySelector(`[class*="_${name}"]`);
      const top = at("group")?.getBoundingClientRect().top ?? 0;
      const row = at("open")?.getBoundingClientRect();
      const name = at("open")?.querySelector('[class*="_name"]')?.getBoundingClientRect();
      return row && name ? [row.top - top, row.height, name.top - top, name.left - row.left] : [];
    });
  await expect(skeleton).toHaveCount(1);
  const before = await places();
  expect(before).toHaveLength(4);
  held.release();
  await expect(dialog.getByText("Owner", { exact: true })).toBeVisible();
  await expect(skeleton).toHaveCount(0);
  await page.waitForTimeout(500);
  for (const [edge, value] of (await places()).entries())
    expect(Math.abs(value - before[edge]!), `edge ${edge}`).toBeLessThanOrEqual(2);
});

test("a room's fast people never show a skeleton", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loadpplf");
  await page.route(ROOM_LISTS, (route) => route.fulfill({ json: { people: [] } }));
  await nothingIsLate(page);
  await watch(page);
  const dialog = await roomDialog(page, baseURL, "People");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // Only the dialog, opened again: the terminal under it had waits of its own.
  await page.evaluate(() => {
    (window as unknown as { __loading: { opacity: number } }).__loading.opacity = 0;
  });
  await page.getByRole("button", { name: /^Room options/ }).click();
  await page.getByRole("menuitem", { name: "People" }).click();
  await expect(dialog.getByRole("heading", { name: "People" })).toBeVisible();
  await page.waitForTimeout(400);
  expect((await seen(page)).opacity).toBeLessThan(0.2);
});

test("a room's lists that fail show their error and no skeleton", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "loadpple");
  await page.route(ROOM_LISTS, (route) => route.fulfill({ status: 503, body: "Unavailable" }));
  for (const item of ["People", "Reported messages", "Moderation log"]) {
    const dialog = await roomDialog(page, baseURL, item);
    await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(dialog.locator("[skullet-loading]")).toHaveCount(0);
    await expect(dialog).not.toContainText("Filler");
  }
});

const NEWS = /\/api\/intelligence\/(articles|overview)(\?|$)/;

/** Where the feed's columns and the topic map's rows sit, in the skeleton or the page. */
const intelligenceEdges = (page: Page, scope: string) =>
  page.evaluate((selector) => {
    const box = (query: string) => document.querySelector(query)?.getBoundingClientRect();
    const list = box(`${selector} ul[class*="rows"]`);
    const story = box('aside[aria-label="Story"]');
    return list && story ? [list.left, list.top, list.width, story.left, story.width] : [];
  }, scope);

test.describe("Intelligence", () => {
  test.beforeAll(ingestNews);

  test("slow news shows each view's skeleton, then swaps in place", async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "loadnews");
    await watch(page);
    const held = gate();
    await page.route(NEWS, async (route) => {
      await held.opened;
      await route.continue();
    });
    await page.goto("/dashboard/intelligence?view=news");
    await expect.poll(async () => (await seen(page)).opacity).toBeGreaterThan(0.9);
    const main = page.getByRole("main");
    // The sections and the feed's tools are there at once; only stories wait.
    const newsView = main.getByRole("group", { name: "News view" });
    await expect(newsView.getByRole("button", { name: "Topics" })).toBeVisible();
    await expect(main.getByRole("heading", { name: "Today" })).toBeVisible();
    for (const skeleton of await skeletons(page).all()) {
      expect(await skeleton.evaluate((node) => node.textContent)).not.toMatch(/\d/);
    }
    // The story's column is held for the stories, so the list does not narrow when they come.
    const before = await intelligenceEdges(page, "main [skullet-loading]");
    expect(before).toHaveLength(5);

    // The topic map's skeleton has a row for every topic, so the map ends where it will.
    await newsView.getByRole("button", { name: "Topics" }).click();
    const mapEdges = (scope: string) =>
      page.evaluate((selector) => {
        const map = document.querySelector(`${selector} ul[class*="mapRows"]`);
        const box = map?.getBoundingClientRect();
        return box ? [map?.children.length, box.top, box.bottom] : [];
      }, scope);
    const mapBefore = await mapEdges("main section[aria-label=News] [skullet-loading]");
    expect(mapBefore).toHaveLength(3);

    held.release();
    await expect(main.getByRole("button", { name: /Show these stories/ }).first()).toBeVisible();
    await page.waitForTimeout(500);
    const mapAfter = await mapEdges("main section[aria-label=News]");
    expect(mapAfter[0]).toBe(mapBefore[0]);
    for (const edge of [1, 2]) {
      expect(Math.abs(mapAfter[edge]! - mapBefore[edge]!), `map edge ${edge}`).toBeLessThanOrEqual(
        2,
      );
    }

    await newsView.getByRole("button", { name: "Stories" }).click();
    await expect(page.locator("[data-article]").first()).toBeVisible();
    await page.waitForTimeout(500);
    const after = await intelligenceEdges(page, "main");
    for (const [edge, value] of after.entries()) {
      expect(Math.abs(value - before[edge]!), `edge ${edge}`).toBeLessThanOrEqual(2);
    }
    await expect(skeletons(page)).toHaveCount(0);
  });

  test("fast news never shows a skeleton", async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "loadnewsfast");
    await nothingIsLate(page);
    await watch(page);
    await page.goto("/dashboard/intelligence?view=news");
    await expect(page.locator("[data-article]").first()).toBeVisible();
    await page.waitForTimeout(400);
    expect((await seen(page)).opacity).toBeLessThan(0.2);
  });

  test("failed news shows its error and no skeleton", async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "loadnewsfail");
    await page.route(NEWS, (route) => route.fulfill({ status: 503, body: "Unavailable" }));
    await page.goto("/dashboard/intelligence?view=news");
    const main = page.getByRole("main");
    await expect(main.getByRole("alert").first()).toBeVisible();
    await main
      .getByRole("group", { name: "News view" })
      .getByRole("button", { name: "Topics" })
      .click();
    await expect(main.getByRole("button", { name: "Try again" }).last()).toBeVisible();
    await expect(main.locator("[skullet-loading]")).toHaveCount(0);
  });
});

const FUNDING = /\/api\/intelligence\/funding(\/|\?|$)/;

/** Where the funding detail's parts sit, in the skeleton or the board. */
const fundingEdges = (page: Page, scope: string) =>
  page.evaluate((selector) => {
    const part = (name: string) =>
      [...document.querySelectorAll(`${selector} [class*="_${name}"]`)].find((node) =>
        [...node.classList].some((each) => each.endsWith(`_${name}`)),
      );
    return ["detail", "scale", "chart", "strip", "marks"].flatMap((name) => {
      const box = part(name)?.getBoundingClientRect();
      return box ? [box.top, box.height] : [];
    });
  }, scope);

test.describe("Funding", () => {
  test.beforeAll(ingestContext);

  test("slow funding shows the board's skeleton without digits, then swaps in place", async ({
    page,
    baseURL,
  }) => {
    await signUp(page.request, baseURL, "loadfund");
    await watch(page);
    const held = gate();
    await page.route(FUNDING, async (route) => {
      await held.opened;
      await route.continue();
    });
    await page.goto("/dashboard/intelligence?view=funding");
    await hydrated(page);
    await expect.poll(async () => (await seen(page)).opacity).toBeGreaterThan(0.9);
    const panel = page.getByRole("region", { name: "Funding", exact: true });
    const skeleton = panel.locator("[skullet-loading]");
    expect(await skeleton.evaluate((node) => node.textContent)).not.toMatch(/\d/);
    // The chart, its scale and the span strip are held, so the detail does not grow when they come.
    const before = await fundingEdges(page, "main section[aria-label=Funding] [skullet-loading]");
    expect(before).toHaveLength(10);

    held.release();
    await expect(panel.getByRole("slider", { name: "Days shown" })).toBeVisible();
    await page.waitForTimeout(500);
    const after = await fundingEdges(page, "main section[aria-label=Funding]");
    for (const [edge, value] of after.entries()) {
      expect(Math.abs(value - before[edge]!), `edge ${edge}`).toBeLessThanOrEqual(2);
    }
    await expect(skeleton).toHaveCount(0);
  });

  test("failed funding shows its error and no skeleton", async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "loadfundfail");
    await page.route(FUNDING, (route) => route.fulfill({ status: 503, body: "Unavailable" }));
    await page.goto("/dashboard/intelligence?view=funding");
    await hydrated(page);
    const panel = page.getByRole("region", { name: "Funding", exact: true });
    await expect(panel.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(panel.locator("[skullet-loading]")).toHaveCount(0);
  });
});

const CALENDAR = /\/api\/intelligence\/calendar\?/;

/** Where the calendar's tiles, table head and first day sit, in the skeleton or the content. */
const calendarEdges = (page: Page, scope: string) =>
  page.evaluate((selector) => {
    const part = (name: string) =>
      [...document.querySelectorAll(`${selector} [class*="_${name}"]`)].find((node) =>
        [...node.classList].some((each) => each.endsWith(`_${name}`)),
      );
    return ["tile", "tableHead", "dayGroupHead"].flatMap((name) => {
      const box = part(name)?.getBoundingClientRect();
      return box ? [box.top, box.height] : [];
    });
  }, scope);

test.describe("Calendar", () => {
  test.beforeAll(ingestContext);

  test("a slow calendar shows its tiles and table without digits, then swaps in place", async ({
    page,
    baseURL,
  }) => {
    await signUp(page.request, baseURL, "loadcal");
    await watch(page);
    const held = gate();
    await page.route(CALENDAR, async (route) => {
      await held.opened;
      await route.continue();
    });
    await page.goto("/dashboard/intelligence?view=calendar");
    await hydrated(page);
    await expect.poll(async () => (await seen(page)).opacity).toBeGreaterThan(0.9);
    const main = page.getByRole("main");
    // The filters and the week are there at once; only the events wait.
    await expect(main.getByRole("group", { name: "Date range" })).toBeVisible();
    for (const skeleton of await skeletons(page).all()) {
      expect(await skeleton.evaluate((node) => node.textContent)).not.toMatch(/\d/);
    }
    const before = await calendarEdges(page, "main [skullet-loading]");
    expect(before).toHaveLength(6);

    held.release();
    await expect(main.getByRole("region", { name: "Economic calendar" })).toBeVisible();
    await expect(main.getByRole("list", { name: "Coming up" })).toBeVisible();
    await page.waitForTimeout(500);
    const after = await calendarEdges(page, "main");
    for (const [edge, value] of after.entries()) {
      expect(Math.abs(value - before[edge]!), `edge ${edge}`).toBeLessThanOrEqual(2);
    }
    await expect(skeletons(page)).toHaveCount(0);
  });

  test("a fast calendar never shows a skeleton", async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "loadcalfast");
    await nothingIsLate(page);
    await watch(page);
    await page.goto("/dashboard/intelligence?view=calendar");
    await expect(page.getByRole("region", { name: "Economic calendar" })).toBeVisible();
    await page.waitForTimeout(400);
    expect((await seen(page)).opacity).toBeLessThan(0.2);
  });

  test("a failed calendar shows its error and no skeleton", async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "loadcalfail");
    await page.route(CALENDAR, (route) => route.fulfill({ status: 503, body: "Unavailable" }));
    await page.goto("/dashboard/intelligence?view=calendar");
    await hydrated(page);
    const main = page.getByRole("main");
    await expect(main.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(main.getByRole("list", { name: "Coming up" })).toHaveCount(0);
    await expect(main.locator("[skullet-loading]")).toHaveCount(0);
  });
});
