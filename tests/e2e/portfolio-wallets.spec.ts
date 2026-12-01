import type { Page } from "@playwright/test";
import { expect, fitsViewport, hydrated, PHONE, signUp, test } from "./fixtures";
import { generatedKey, installWallet } from "./wallet";

const dialog = (page: Page) => page.getByRole("dialog");
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

/** Connects the pretend wallet from the portfolio. */
async function connect(page: Page) {
  await page.locator("main").getByRole("button", { name: "Connect wallet" }).click();
  await dialog(page).getByRole("button", { name: "Test Wallet" }).click();
  await dialog(page).getByRole("button", { name: "Sign message" }).click();
  await expect(dialog(page).getByText("History read", { exact: true })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(dialog(page)).toHaveCount(0);
}

async function open(page: Page, baseURL: string | undefined, label: string) {
  await signUp(page.request, baseURL, label);
  await page.goto("/dashboard/portfolio");
  await hydrated(page);
}

const EMPTY = /\/api\/portfolio(?:\?|$)/;

/** What the API answers without a demo, as in production. */
async function withoutDemo(page: Page) {
  await page.route(EMPTY, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (body.source !== "simulated") return route.fulfill({ response, json: body });
    return route.fulfill({
      json: {
        ...body,
        source: "hyperliquid",
        available_from_ms: null,
        current: null,
        curve: [],
        previous: null,
        stats: null,
        trades: [],
        closed_ids: [],
        filtered_ids: [],
        positions: [],
        assets: [],
        visible_assets: [],
        movements: [],
      },
    });
  });
}

test(
  "connecting a wallet replaces the demo with what Hyperliquid says",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await installWallet(page);
    await open(page, baseURL, "pwallet");
    await expect(page.getByText("Demo data", { exact: true })).toBeVisible();
    await connect(page);
    await expect(page.getByText("Demo data", { exact: true })).toHaveCount(0);
    // Offline tests read a pretend Hyperliquid, and the page says that too.
    await expect(page.getByText("Simulated Hyperliquid", { exact: true })).toBeVisible();
    const performance = region(page, "Performance");
    await expect(performance.getByRole("tab", { name: "P&L", exact: true })).toBeVisible();
    await expect(performance.getByRole("tab", { name: "Unrealized P&L" })).toHaveCount(0);
    await page.getByRole("button", { name: "All time", exact: true }).click();
    await expect(region(page, "What this covers")).toContainText("agree with Hyperliquid");
    // Money that came in is said apart, and is no gain.
    const equity = region(page, "Equity change");
    const deposits = equity.getByText("net deposits", { exact: true }).locator("..");
    await expect(deposits).toContainText("8,500.00");
    await expect(deposits.locator("[data-pnl]")).toHaveCount(0);
    await expect(equity.locator('[data-movement="transfers"]')).not.toHaveAttribute("data-pnl");
    await expect(equity.getByText(/^P&L since /)).toBeVisible();
    const movements = region(page, "Equity change").getByRole("radio");
    await expect(movements).toHaveCount(8);
    for (const name of ["Transfers", "Funding", "Trading fees", "Open P&L and other"]) {
      await expect(
        movements.and(page.getByRole("radio", { name: new RegExp(`^${name}`) })),
      ).toBeVisible();
    }
    await expect(page.getByRole("table", { name: "Open positions" })).toBeVisible();
    const trades = page.getByRole("table", { name: "Closed trades" });
    await trades
      .getByRole("button", { name: /^View .* trade/ })
      .first()
      .click();
    await expect(dialog(page)).toContainText("Funding");
    await page.keyboard.press("Escape");
    expect(await fitsViewport(page)).toBe(true);
    await testInfo.attach("portfolio", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  },
);

test(
  "production has no demo: without a wallet the page asks for one",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await withoutDemo(page);
    await installWallet(page);
    await open(page, baseURL, "pempty");
    await expect(
      page.getByRole("heading", { name: "Connect a wallet to see your portfolio" }),
    ).toBeVisible();
    await expect(page.locator("main")).toContainText("Can't trade, move funds or see your keys");
    await testInfo.attach("empty", { body: await page.screenshot(), contentType: "image/png" });
    expect(await fitsViewport(page)).toBe(true);
    await connect(page);
    await expect(region(page, "Performance")).toBeVisible();
  },
);

test("one wallet or all of them, and a disconnected one leaves", async ({ page, baseURL }) => {
  const wallet = await installWallet(page);
  await open(page, baseURL, "pmany");
  await connect(page);
  wallet.keys = [generatedKey()];
  await page.goto("/dashboard/settings");
  await connect(page);
  await page.goto("/dashboard/portfolio");
  const covers = region(page, "What this covers");
  await expect(covers).toBeVisible();
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route(/\/api\/portfolio\?.*wallet=/, async (route) => {
    await held;
    await route.fallback();
  });
  const asked = page.waitForRequest((request) => /\/api\/portfolio\?.*wallet=/.test(request.url()));
  await page.getByRole("button", { name: "All wallets" }).click();
  await page.getByRole("menuitemradio", { name: "Test Wallet (2)" }).click();
  expect((await asked).url()).not.toContain("0x");
  // One wallet's figures never stand under another's name: a skeleton does until its own arrive.
  await expect(page.locator("main [skullet-loading]").first()).toBeAttached();
  await expect(region(page, "Performance")).toHaveCount(0);
  release();
  await expect(region(page, "Performance")).toBeVisible();
  await expect(page.getByRole("button", { name: "Test Wallet", exact: true })).toBeVisible();
  const list = await (await page.request.get("/api/wallets")).json();
  const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
  for (const { id } of list.wallets) {
    const gone = await page.request.delete(`/api/wallets/${id}`, { headers: { Origin: origin } });
    expect(gone.status()).toBe(204);
  }
  await page.reload();
  await expect(page.getByText("Demo data", { exact: true })).toBeVisible();
});

test("an outage keeps what was read on screen and says so", async ({ page, baseURL }) => {
  await installWallet(page);
  await open(page, baseURL, "pdown");
  await connect(page);
  await expect(region(page, "What this covers")).toBeVisible();
  await page.route("**/api/wallets/*/sync", (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: "venue_unavailable", message: "Hyperliquid can't be reached." } },
    }),
  );
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText("Hyperliquid can't be reached.")).toBeVisible();
  await expect(region(page, "Performance")).toBeVisible();
  await page.unroute("**/api/wallets/*/sync");
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText("Hyperliquid can't be reached.")).toHaveCount(0);
});
