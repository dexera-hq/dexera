import { API_ERRORS } from "../../packages/api-client/src/generated/contract";
import { expect, fitsViewport, hydrated, PHONE, signUp, test } from "./fixtures";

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
    await expect(panel.getByText("Simulated prices · Refreshes every 5 seconds")).toBeVisible();
    await panel.getByRole("button", { name: "Add market", exact: true }).click();
    const search = page.getByRole("dialog", { name: "Market search" });
    await search.getByRole("combobox", { name: "Search markets" }).fill("ETH-PERP");
    await search.getByRole("option", { name: /ETH-PERP/ }).click();
    await panel.getByRole("button", { name: "Open ETH perpetual chart" }).click();
    await expect(page).toHaveURL(/instrument=ETH-PERP/);
    await panel.getByRole("button", { name: "New list", exact: true }).click();
    const create = page.getByRole("dialog", { name: "Create watchlist" });
    await create.getByRole("textbox", { name: "List name" }).fill("Research");
    await create.getByRole("button", { name: "Create list", exact: true }).click();
    await expect(create).toBeHidden();
    await expect(panel.getByRole("button", { name: "Watchlist name: Research" })).toBeVisible();
    await panel.getByRole("button", { name: "Add current market", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Open ETH perpetual chart" })).toBeVisible();
    await panel.getByRole("button", { name: "Watchlist name: Research" }).click();
    const rename = panel.getByRole("textbox", { name: "Watchlist name" });
    await rename.fill("Long term");
    await rename.press("Enter");
    await expect(panel.getByRole("button", { name: "Watchlist name: Long term" })).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
    await testInfo.attach("watchlist", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await page.reload();
    await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
    await panel.getByRole("combobox", { name: "Watchlist", exact: true }).click();
    await page.getByRole("option", { name: "Long term", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Open ETH perpetual chart" })).toBeVisible();
    await panel.getByRole("button", { name: "Remove ETH perpetual from Long term" }).click();
    await expect(panel.getByText("No markets in this list")).toBeVisible();
    await panel.getByRole("button", { name: "Delete list", exact: true }).click();
    const deletion = page.getByRole("dialog", { name: "Delete watchlist", exact: true });
    await deletion.getByRole("button", { name: "Delete watchlist", exact: true }).click();
    await expect(deletion).toBeHidden();
    await expect(panel.getByRole("button", { name: "New list", exact: true })).toBeFocused();
    await expect(panel.getByRole("heading", { name: "Favorites", exact: true })).toBeVisible();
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
    await panel.getByRole("button", { name: "Add current market", exact: true }).click();
    await expect(panel.getByText(/changed elsewhere/)).toBeVisible();
    await panel.getByRole("button", { name: "Reload watchlists" }).click();
    await expect(panel.getByRole("button", { name: "Open SOL perpetual chart" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Open BTC perpetual chart" })).toHaveCount(0);
    await page.route("**/api/watchlists/quotes?*", (route) =>
      route.fulfill({ status: 503, json: { error: API_ERRORS.watchlists_unavailable.error } }),
    );
    await expect(
      panel.getByText("Prices could not refresh. Saved markets are still available."),
    ).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByRole("button", { name: "Open SOL perpetual chart" })).toBeVisible();
    await page.unroute("**/api/watchlists/quotes?*");
    await panel.getByRole("button", { name: "Retry prices" }).click();
    await expect(panel.getByText("Simulated prices · Refreshes every 5 seconds")).toBeVisible();
  },
);

test("watchlist proxies require a session and reject cross-origin edits", async ({
  page,
  baseURL,
}) => {
  expect((await page.request.get("/api/watchlists")).status()).toBe(401);
  expect((await page.request.get("/api/watchlists/quotes?list=favorites")).status()).toBe(401);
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
    (await page.request.get("/api/watchlists/quotes?list=favorites&list=other")).status(),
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

test("long watchlists fit responsive themes and the search works by keyboard", async ({
  page,
  baseURL,
}, testInfo) => {
  await signUp(page.request, baseURL, "layout");
  const name = "A long watchlist for spot and perpetuals";
  expect(name.length).toBeLessThanOrEqual(40);
  const saved = await page.request.put("/api/watchlists", {
    headers: { Origin: new URL(baseURL!).origin },
    data: {
      revision: 0,
      lists: [
        { id: "favorites", name: "Favorites", instruments: ["BTC-PERP", "ETH-PERP", "SOL-PERP"] },
        { id: "10000000-0000-4000-8000-000000000001", name, instruments: ["BTC-PERP", "ETH-PERP"] },
      ],
    },
  });
  expect(saved.status()).toBe(200);
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("tab", { name: "Watchlist", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Watchlist", exact: true });
  await panel.getByRole("combobox", { name: "Watchlist", exact: true }).click();
  await page.getByRole("option", { name, exact: true }).click();
  for (const width of [320, 390, 768, 1024, 1440]) {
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
      const selector = await panel
        .getByRole("combobox", { name: "Watchlist", exact: true })
        .boundingBox();
      expect(selector && selector.x >= 0 && selector.x + selector.width <= width).toBeTruthy();
      const remove = await panel
        .getByRole("button", { name: `Remove BTC perpetual from ${name}` })
        .boundingBox();
      expect(remove && remove.x >= 0 && remove.x + remove.width <= width).toBeTruthy();
      await testInfo.attach(`watchlist-${width}-${theme}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    }
  }
  await panel.getByRole("button", { name: "Add market", exact: true }).focus();
  await page.keyboard.press("Enter");
  const search = page.getByRole("dialog", { name: "Market search" });
  await expect(search.getByRole("combobox", { name: "Search markets" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  await expect(panel.getByRole("button", { name: "Add market", exact: true })).toBeFocused();
});
