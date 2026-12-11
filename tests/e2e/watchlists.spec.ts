import type { Page } from "@playwright/test";
import { API_ERRORS } from "../../packages/api-client/src/generated/contract";
import { expect, fitsViewport, hydrated, PHONE, signUp, test } from "./fixtures";

const watchlist = (page: Page) => page.getByRole("tabpanel", { name: "Watchlist", exact: true });

/** The list selector, which names the list on screen. */
const selector = (page: Page, name = "") =>
  watchlist(page).getByRole("button", { name: `Watchlist: ${name}` });

const FAILED = { status: 503, json: { error: API_ERRORS.watchlists_unavailable.error } };

async function chooseList(page: Page, name: string) {
  await selector(page).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
  await expect(selector(page, name)).toBeVisible();
}

async function watchlistAction(page: Page, name: string) {
  await page
    .getByRole("tabpanel", { name: "Watchlist", exact: true })
    .getByRole("button", { name: "More actions", exact: true })
    .click();
  const item = page.getByRole("menuitem", { name, exact: true });
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    const box = await item.boundingBox();
    expect(box?.height, "menu actions have a phone touch target").toBeGreaterThanOrEqual(44);
  }
  await item.click();
}

test(
  "watchlists persist favorites and named lists and open their markets",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await signUp(page.request, baseURL, "watch");
    await page.goto("/dashboard/terminal?instrument=BTC-PERP");
    await hydrated(page);
    await page.getByRole("button", { name: "Add market to Favorites", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Remove market from Favorites", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
    const panel = page.getByRole("tabpanel", { name: "Watchlist", exact: true });
    await expect(panel.getByRole("button", { name: "Open BTC perpetual chart" })).toBeVisible();
    await expect(panel.getByText("Simulated prices")).toBeVisible();
    await panel.getByRole("button", { name: "Add market", exact: true }).click();
    const search = page.getByRole("dialog", { name: "Market search" });
    await search.getByRole("combobox", { name: "Search markets" }).fill("ETH-PERP");
    await search.getByRole("option", { name: /ETH-PERP/ }).click();
    await panel.getByRole("button", { name: "Open ETH perpetual chart" }).click();
    await expect(page).toHaveURL(/instrument=ETH-PERP/);
    await watchlistAction(page, "New list");
    const create = page.getByRole("dialog", { name: "Create a list" });
    await create.getByRole("textbox", { name: "List name" }).fill("Research");
    await create.getByRole("button", { name: "Create list", exact: true }).click();
    await expect(create).toBeHidden();
    await expect(selector(page, "Research")).toBeVisible();
    await expect(panel.getByRole("button", { name: "More actions", exact: true })).toBeFocused();
    await watchlistAction(page, "Add ETH perpetual");
    await expect(panel.getByRole("button", { name: "Open ETH perpetual chart" })).toBeVisible();
    await watchlistAction(page, "Rename list");
    const name = panel.getByRole("textbox", { name: "List name" });
    await expect(name).toBeFocused();
    await name.fill("Favorites");
    await panel.getByRole("button", { name: "Save list name" }).click();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(name).toHaveAccessibleDescription(/Choose a name you haven't used yet\./);
    await name.fill("Long term");
    await name.press("Enter");
    await expect(name).toBeHidden();
    await expect(panel.getByRole("button", { name: "More actions", exact: true })).toBeFocused();
    await expect(selector(page, "Long term")).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
    await testInfo.attach("watchlist", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await page.reload();
    await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
    await chooseList(page, "Long term");
    // Favorites has the market too, in rows that fade out as this list's come in.
    await expect(panel.getByRole("button", { name: "Open ETH perpetual chart" })).toHaveCount(1);
    await panel.getByRole("button", { name: "Remove ETH perpetual from Long term" }).click();
    await expect(panel.getByText("No markets in this list")).toBeVisible();
    await watchlistAction(page, "Delete list");
    const deletion = page.getByRole("dialog", { name: "Delete “Long term”?" });
    await deletion.getByRole("button", { name: "Delete list", exact: true }).click();
    await expect(deletion).toBeHidden();
    await expect(panel.getByRole("button", { name: "More actions", exact: true })).toBeFocused();
    await expect(selector(page, "Favorites")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Open BTC perpetual chart" })).toBeVisible();
    await page.getByRole("button", { name: "Remove market from Favorites", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Open ETH perpetual chart" })).toHaveCount(0);
  },
);

test(
  "a stale edit cannot overwrite another browser and price failures retain saved markets",
  PHONE,
  async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "race");
    await page.goto("/dashboard/terminal?instrument=BTC-PERP");
    await hydrated(page);
    await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
    const panel = page.getByRole("tabpanel", { name: "Watchlist", exact: true });
    await expect(panel.getByText("No markets in this list")).toBeVisible();
    const remote = await page.request.put("/api/watchlists", {
      headers: { Origin: new URL(baseURL!).origin },
      data: {
        revision: 0,
        lists: [{ id: "favorites", name: "Favorites", instruments: ["SOL-PERP"] }],
      },
    });
    expect(remote.status()).toBe(200);
    await watchlistAction(page, "Add BTC perpetual");
    await expect(panel.getByText(/changed elsewhere/)).toBeVisible();
    await panel.getByRole("button", { name: "Reload watchlists" }).click();
    await expect(panel.getByRole("button", { name: "Open SOL perpetual chart" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Open BTC perpetual chart" })).toHaveCount(0);
    await page.route("**/api/watchlists/stream?*", (route) =>
      route.fulfill({ status: 503, json: { error: API_ERRORS.watchlists_unavailable.error } }),
    );
    // A stream lasts over a minute, so one is made to open: the panel leaves and comes back.
    await page.getByRole("tab", { name: "Alerts", exact: true }).click();
    await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
    // Prices kept from before are delayed; a panel that has none says they are unavailable.
    await expect(panel.getByText(/Delayed prices|Prices unavailable/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(panel.getByRole("button", { name: "Open SOL perpetual chart" })).toBeVisible();
    await page.unroute("**/api/watchlists/stream?*");
    await panel.getByRole("button", { name: "Retry prices" }).click();
    await expect(panel.getByText("Simulated prices")).toBeVisible();
  },
);

test("watchlist proxies require a session and reject cross-origin edits", async ({
  page,
  baseURL,
}) => {
  expect((await page.request.get("/api/watchlists")).status()).toBe(401);
  expect((await page.request.get("/api/watchlists/stream?list=favorites")).status()).toBe(401);
  await signUp(page.request, baseURL, "origin");
  const data = { revision: 0, lists: [{ id: "favorites", name: "Favorites", instruments: [] }] };
  expect(
    (
      await page.request.put("/api/watchlists", {
        headers: { Origin: "https://elsewhere.invalid" },
        data,
      })
    ).status(),
  ).toBe(403);
  expect(
    (await page.request.get("/api/watchlists/stream?list=favorites&list=other")).status(),
  ).toBe(400);
  expect((await page.request.get("/api/watchlists")).status()).toBe(200);
  const origin = { Origin: new URL(baseURL!).origin };
  const replace = (revision: number, instruments: string[]) =>
    page.request.put("/api/watchlists", {
      headers: origin,
      data: { revision, lists: [{ id: "favorites", name: "Favorites", instruments }] },
    });
  const firstWrites = await Promise.all([replace(0, ["BTC-PERP"]), replace(0, ["ETH-PERP"])]);
  expect(firstWrites.map((response) => response.status()).sort()).toEqual([200, 409]);
  const concurrentEdits = await Promise.all([
    replace(1, ["BTC-PERP", "SOL-PERP"]),
    replace(1, ["ETH-PERP", "SOL-PERP"]),
  ]);
  expect(concurrentEdits.map((response) => response.status()).sort()).toEqual([200, 409]);
  const final = await (await page.request.get("/api/watchlists")).json();
  expect(final.revision).toBe(2);
  expect(final.lists[0].instruments).toHaveLength(2);
});

test(
  "long watchlists fit responsive themes and the search works by keyboard",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await signUp(page.request, baseURL, "layout");
    const name = "A long watchlist for spot and perpetuals";
    expect(name.length).toBeLessThanOrEqual(40);
    const saved = await page.request.put("/api/watchlists", {
      headers: { Origin: new URL(baseURL!).origin },
      data: {
        revision: 0,
        lists: [
          { id: "favorites", name: "Favorites", instruments: ["BTC-PERP", "ETH-PERP", "SOL-PERP"] },
          {
            id: "10000000-0000-4000-8000-000000000001",
            name,
            instruments: ["BTC-PERP", "ETH-PERP"],
          },
        ],
      },
    });
    expect(saved.status()).toBe(200);
    await page.goto("/dashboard/terminal");
    await hydrated(page);
    await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
    const panel = page.getByRole("tabpanel", { name: "Watchlist", exact: true });
    await chooseList(page, name);
    // Arc's small control with a mouse, as in the other tool tabs; 44px on a touch screen.
    const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    const target = touch ? 44 : 36;
    for (const width of [320, 390, 768, 901, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [theme, accent] of [
        ["dark", "neutral"],
        ["light", "blue"],
      ]) {
        await page.locator("html").evaluate(
          (element, settings) => {
            element.setAttribute("data-theme", settings[0]!);
            element.setAttribute("data-accent", settings[1]!);
          },
          [theme!, accent!],
        );
        await panel.scrollIntoViewIfNeeded();
        await expect(panel.getByRole("button", { name: "Add market", exact: true })).toBeVisible();
        await expect(panel.getByRole("button", { name: "Open BTC perpetual chart" })).toBeVisible();
        expect(await fitsViewport(page)).toBe(true);
        const control = await selector(page, name).boundingBox();
        expect(control && control.x >= 0 && control.x + control.width <= width).toBeTruthy();
        const add = await panel
          .getByRole("button", { name: "Add market", exact: true })
          .boundingBox();
        const actions = await panel
          .getByRole("button", { name: "More actions", exact: true })
          .boundingBox();
        expect(control && add && actions).toBeTruthy();
        for (const button of [add!, actions!]) {
          expect(Math.abs(button.y - control!.y), "toolbar controls share a top edge").toBeLessThan(
            1,
          );
          expect(
            Math.abs(button.height - control!.height),
            "toolbar controls have equal heights",
          ).toBeLessThan(1);
          expect(button.width).toBeGreaterThanOrEqual(target);
          expect(button.height).toBeGreaterThanOrEqual(target);
        }
        // Nothing in the header reaches past the chart's column, over the panel.
        const star = await page
          .getByRole("button", { name: "Remove market from Favorites", exact: true })
          .boundingBox();
        const column = await page.locator("main header").boundingBox();
        expect(star!.x + star!.width).toBeLessThanOrEqual(column!.x + column!.width + 0.5);
        expect(Math.min(star!.width, star!.height)).toBeGreaterThanOrEqual(target);
        const remove = await panel
          .getByRole("button", { name: `Remove BTC perpetual from ${name}` })
          .boundingBox();
        expect(remove && remove.x >= 0 && remove.x + remove.width <= width).toBeTruthy();
        // The desktop rows' icon buttons are Alerts' 32px; a touch screen's are full targets.
        expect(Math.min(remove!.width, remove!.height)).toBeGreaterThanOrEqual(touch ? 44 : 32);
        await testInfo.attach(`watchlist-${width}-${theme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
      }
    }
    const actions = panel.getByRole("button", { name: "More actions", exact: true });
    await actions.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Rename list", exact: true }).focus();
    await page.keyboard.press("Enter");
    const field = panel.getByRole("textbox", { name: "List name" });
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(field).toBeHidden();
    await expect(actions).toBeFocused();
    await expect(selector(page, name)).toBeVisible();
    await panel.getByRole("button", { name: "Add market", exact: true }).focus();
    await page.keyboard.press("Enter");
    const search = page.getByRole("dialog", { name: "Market search" });
    await expect(search.getByRole("combobox", { name: "Search markets" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();
    await expect(panel.getByRole("button", { name: "Add market", exact: true })).toBeFocused();
  },
);

test(
  "a failed star goes back, says why where it can be seen, and recovers",
  PHONE,
  async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "star");
    await page.goto("/dashboard/terminal?instrument=BTC-PERP");
    await hydrated(page);
    const held = { release: () => {} };
    const opened = new Promise<void>((resolve) => {
      held.release = resolve;
    });
    await page.route("**/api/watchlists", async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      await opened;
      await route.fulfill(FAILED);
    });
    const header = page.locator("main header");
    const before = await header.boundingBox();
    await page.getByRole("button", { name: "Add market to Favorites", exact: true }).click();
    // The star answers before the server does.
    await expect(
      page.getByRole("button", { name: "Remove market from Favorites", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    held.release();
    await expect(
      page.getByRole("button", { name: "Add market to Favorites", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    // Another tab is open, so a toast says it, and the chart stays where it was.
    const toast = page.getByRole("button", { name: "Reload", exact: true });
    await expect(toast).toBeVisible();
    expect((await header.boundingBox())?.height).toBe(before?.height);
    await page.unroute("**/api/watchlists");
    await toast.click();
    await expect(
      page.getByRole("button", { name: "Add market to Favorites", exact: true }),
    ).not.toHaveAttribute("aria-disabled", "true");
  },
);

test("removing by keyboard keeps focus in the list, and a failed list recovers in its dialog", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "keys");
  await page.request.put("/api/watchlists", {
    headers: { Origin: new URL(baseURL!).origin },
    data: {
      revision: 0,
      lists: [{ id: "favorites", name: "Favorites", instruments: ["BTC-PERP", "ETH-PERP"] }],
    },
  });
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
  const panel = watchlist(page);
  await panel.getByRole("button", { name: "Remove BTC perpetual from Favorites" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    panel.getByRole("button", { name: "Remove ETH perpetual from Favorites" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel.getByText("No markets in this list")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Add market", exact: true })).toBeFocused();

  await watchlistAction(page, "New list");
  const create = page.getByRole("dialog", { name: "Create a list" });
  const name = create.getByRole("textbox", { name: "List name" });
  await expect(name).toBeFocused();
  await page.route("**/api/watchlists", (route) =>
    route.request().method() === "PUT" ? route.fulfill(FAILED) : route.continue(),
  );
  await name.fill("Majors");
  await name.press("Enter");
  await expect(create.getByText(FAILED.json.error.message)).toBeVisible();
  await expect(create.getByRole("button", { name: "Create list" })).toBeDisabled();
  await page.unroute("**/api/watchlists");
  await create.getByRole("button", { name: "Reload watchlists" }).click();
  await create.getByRole("button", { name: "Create list" }).click();
  await expect(create).toBeHidden();
  await expect(selector(page, "Majors")).toBeVisible();
});

test("rows hold their height as prices arrive, and prices stay through an edit", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "prices");
  await page.request.put("/api/watchlists", {
    headers: { Origin: new URL(baseURL!).origin },
    data: {
      revision: 0,
      lists: [{ id: "favorites", name: "Favorites", instruments: ["BTC-PERP", "ETH-PERP"] }],
    },
  });
  let release = () => {};
  let opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/watchlists/stream?*", async (route) => {
    await opened;
    await route.continue().catch(() => {});
  });
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
  const row = watchlist(page).getByRole("button", { name: "Open ETH perpetual chart" });
  await expect(row.locator("[skullet-bar]")).toHaveCount(2);
  await page.waitForTimeout(600);
  const before = await row.boundingBox();
  release();
  await expect(row).toContainText("%");
  expect(await row.boundingBox()).toEqual(before);
  opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  await watchlist(page)
    .getByRole("button", { name: "Remove BTC perpetual from Favorites" })
    .click();
  await expect(watchlist(page).getByRole("listitem")).toHaveCount(1);
  await expect(row).toContainText("%");
  release();
});

const PRICES = /\/api\/watchlists\/stream\?/;

async function openFavorites(page: Page, baseURL: string | undefined, name: string) {
  await signUp(page.request, baseURL, name);
  await page.request.put("/api/watchlists", {
    headers: { Origin: new URL(baseURL!).origin },
    data: {
      revision: 0,
      lists: [{ id: "favorites", name: "Favorites", instruments: ["BTC-PERP", "ETH-PERP"] }],
    },
  });
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
  return watchlist(page).getByRole("button", { name: "Open ETH perpetual chart" });
}

test("one request keeps prices moving, and only while they can be seen", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(60_000);
  let opened = 0;
  let ended = 0;
  let polled = 0;
  page.on("request", (request) => {
    if (PRICES.test(request.url())) opened += 1;
    else if (/\/api\/watchlists\/./.test(request.url())) polled += 1;
  });
  for (const event of ["requestfailed", "requestfinished"] as const)
    page.on(event, (request) => {
      if (PRICES.test(request.url())) ended += 1;
    });
  const row = await openFavorites(page, baseURL, "stream");
  await expect(row).toContainText("%");
  const before = await row.textContent();
  // Two more batches, on the request that brought the first.
  await expect(row).not.toHaveText(before ?? "", { timeout: 15_000 });
  expect([opened, ended, polled]).toEqual([1, 0, 0]);

  // A hidden tab ends it and keeps the prices; coming back opens another at once.
  const show = (state: string) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { value, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  await show("hidden");
  await expect.poll(() => ended).toBe(1);
  await page.waitForTimeout(6_000);
  expect(opened).toBe(1);
  await expect(row).toContainText("%");
  await show("visible");
  await expect.poll(() => opened).toBe(2);
  await expect(row).toContainText("%");
  await page.getByRole("tab", { name: "Alerts", exact: true }).click();
  await expect.poll(() => ended).toBe(2);
});

test("a stream that ends or meets a short limit resumes, and a lost session signs in", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const quotes = (last: number) =>
    ["BTC-PERP", "ETH-PERP"].map((instrument) => ({
      instrument,
      time_ms: Date.now(),
      last,
      change_24h: 0.01,
    }));
  const times: number[] = [];
  await page.route(PRICES, async (route) => {
    const opened = times.push(Date.now());
    if (opened === 2)
      return route.fulfill({
        status: 429,
        json: { error: { code: "rate_limited", message: "Wait.", retry_after_seconds: 2 } },
      });
    if (opened === 4)
      return route.fulfill({ status: 401, json: { error: API_ERRORS.unauthenticated.error } });
    const event = {
      type: "quotes",
      source: "simulated",
      quotes: quotes(opened === 1 ? 1111 : 2222),
    };
    await route.fulfill({
      headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      body: `data: ${JSON.stringify(event)}\n\n`,
    });
  });
  const login = page.waitForRequest(/\/api\/auth\/expired\?next=/, { timeout: 50_000 });
  const row = await openFavorites(page, baseURL, "limit");
  await expect(row).toContainText("1,111");
  await expect.poll(() => times.length).toBeGreaterThanOrEqual(2);
  await expect(watchlist(page).getByText("Delayed prices")).toHaveCount(0);
  await expect.poll(() => times.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
  expect((times[2] ?? 0) - (times[1] ?? 0)).toBeGreaterThanOrEqual(1_900);
  // Only the answer is made up: the session lives, so the sign in page sends the browser back.
  await login;
});
