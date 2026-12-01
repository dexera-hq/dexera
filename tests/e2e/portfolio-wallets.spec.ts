import type { Page } from "@playwright/test";
import { expect, fitsViewport, hydrated, PHONE, signUp, test } from "./fixtures";
import { connect, generatedKey, installWallet } from "./wallet";

const dialog = (page: Page) => page.getByRole("dialog");
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

async function open(page: Page, baseURL: string | undefined, label: string) {
  await signUp(page.request, baseURL, label);
  await page.goto("/dashboard/portfolio");
  await hydrated(page);
}

test(
  "connecting a wallet shows what Hyperliquid says",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await installWallet(page);
    await open(page, baseURL, "pwallet");
    await connect(page);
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
    const snapshot = await (await page.request.get("/api/portfolio?period=all")).json();
    const positions = page.getByRole("table", { name: "Open positions", exact: true });
    if (snapshot.positions.length) {
      await expect(positions).toBeVisible();
      await expect(positions.locator("tbody tr")).toHaveCount(snapshot.positions.length);
    } else {
      await expect(positions).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: "No open positions", exact: true }),
      ).toBeVisible();
    }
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

test("without a wallet the page asks for one", PHONE, async ({ page, baseURL }, testInfo) => {
  await installWallet(page);
  await open(page, baseURL, "pempty");
  await expect(
    page.getByRole("heading", { name: "Connect a wallet to see your portfolio" }),
  ).toBeVisible();
  await testInfo.attach("empty", { body: await page.screenshot(), contentType: "image/png" });
  expect(await fitsViewport(page)).toBe(true);
  await connect(page);
  await expect(region(page, "Performance")).toBeVisible();
});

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
  await expect(
    page.getByRole("heading", { name: "Connect a wallet to see your portfolio" }),
  ).toBeVisible();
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
