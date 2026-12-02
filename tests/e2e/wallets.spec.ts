import type { Page } from "@playwright/test";
import { expect, fitsViewport, hydrated, PHONE, signUp, test } from "./fixtures";
import { generatedKey, installWallet, type Key, personalSign } from "./wallet";

async function open(page: Page, baseURL: string | undefined, label: string) {
  const account = await signUp(page.request, baseURL, label);
  await page.goto("/dashboard/settings");
  await hydrated(page);
  return account;
}

const connect = (page: Page) =>
  page.locator("main").getByRole("button", { name: "Connect wallet" }).click();
const dialog = (page: Page) => page.getByRole("dialog");
const choose = (page: Page) => dialog(page).getByRole("button", { name: "Test Wallet" }).click();
const sign = (page: Page) => dialog(page).getByRole("button", { name: "Sign message" }).click();
const row = (page: Page, name: string) => page.getByRole("group", { name, exact: true });

async function link(page: Page) {
  await connect(page);
  await choose(page);
  await sign(page);
  await expect(dialog(page).getByText("History read", { exact: true })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(dialog(page)).toHaveCount(0);
}

const act = async (page: Page, name: string, action: string) => {
  await row(page, name)
    .getByRole("button", { name: `${name} actions` })
    .click();
  await page.getByRole("menuitem", { name: action }).click();
};

const error = (status: number, code: string, message = "No.") => ({
  status,
  json: { error: { code, message } },
});

test(
  "a wallet is connected, named, refreshed and disconnected",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    const wallet = await installWallet(page);
    const account = await open(page, baseURL, "wallet");
    await connect(page);
    await choose(page);
    await testInfo.attach("prove", { body: await page.screenshot(), contentType: "image/png" });
    expect(await fitsViewport(page)).toBe(true);
    await sign(page);
    await expect(dialog(page).getByText("History read", { exact: true })).toBeVisible();
    // It says who it links to and what it does not allow, and it is all that was ever asked.
    expect(wallet.message).toContain(account.username);
    expect(wallet.message).toContain("moves no funds");
    expect(new Set(wallet.asked)).toEqual(
      new Set(["eth_requestAccounts", "eth_chainId", "personal_sign"]),
    );
    await dialog(page).getByRole("button", { name: "Done" }).click();
    const address = wallet.keys[0]?.address ?? "";
    await expect(row(page, "Test Wallet")).toContainText(new RegExp(`${address.slice(-4)}`, "i"));
    // The whole address is in no markup.
    expect((await page.content()).toLowerCase()).not.toContain(address);

    await page.getByRole("button", { name: /^Wallet name: / }).click();
    await page.getByRole("textbox", { name: "Wallet name" }).fill("Main");
    await page.getByRole("textbox", { name: "Wallet name" }).press("Enter");
    await expect(row(page, "Main")).toBeVisible();
    await page.reload();
    await expect(row(page, "Main")).toBeVisible();
    const synced = page.waitForResponse((response) => response.url().endsWith("/sync"));
    await act(page, "Main", "Refresh");
    expect((await synced).status()).toBe(200);
    await testInfo.attach("settings", { body: await page.screenshot(), contentType: "image/png" });
    expect(await fitsViewport(page)).toBe(true);

    await act(page, "Main", "Disconnect");
    await expect(dialog(page)).toContainText("deleted from Dexera now");
    await dialog(page).getByRole("button", { name: "Disconnect" }).click();
    await expect(row(page, "Main")).toHaveCount(0);
    await page.reload();
    await expect(
      page.locator("main").getByRole("button", { name: "Connect wallet" }),
    ).toBeVisible();
  },
);

test("wallets hold their place while they load", async ({ page, baseURL }) => {
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route("**/api/wallets", async (route) => {
    await held;
    await route.fallback();
  });
  await open(page, baseURL, "wskeleton");
  const skeleton = page.getByRole("region", { name: "Wallets" }).locator("[skullet-loading]");
  await expect(skeleton).toBeVisible();
  expect(await skeleton.textContent()).not.toMatch(/\d/);
  release();
  await expect(page.locator("main").getByRole("button", { name: "Connect wallet" })).toBeVisible();
  await expect(skeleton).toHaveCount(0);
});

test("a wallet that refuses, is locked or is busy says so and can be tried again", async ({
  page,
  baseURL,
}) => {
  const wallet = await installWallet(page);
  await open(page, baseURL, "refuse");
  await connect(page);
  for (const [code, title] of [
    [4001, "Request cancelled"],
    [4100, "Test Wallet shared no account"],
    [-32002, "Test Wallet is waiting for you"],
    [4900, "Test Wallet is offline"],
    [-32603, "Test Wallet didn't answer as expected"],
  ] as const) {
    wallet.errors = { eth_requestAccounts: code };
    await choose(page);
    await expect(dialog(page).getByText(title)).toBeVisible();
  }
  // Locked: it answers, with no account.
  wallet.errors = {};
  const keys = wallet.keys;
  wallet.keys = [];
  await choose(page);
  await expect(dialog(page).getByText("Test Wallet shared no account")).toBeVisible();
  wallet.keys = keys;
  wallet.errors = { personal_sign: 4001 };
  await choose(page);
  await sign(page);
  await expect(dialog(page).getByText("Request cancelled")).toBeVisible();
  wallet.errors = {};
  await sign(page);
  await expect(dialog(page).getByText("History read", { exact: true })).toBeVisible();
});

test("another account's signature links nothing", async ({ page, baseURL }) => {
  const wallet = await installWallet(page);
  await open(page, baseURL, "mismatch");
  wallet.signer = generatedKey();
  await connect(page);
  await choose(page);
  await sign(page);
  await expect(dialog(page).getByText("Signed by another account")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row(page, "Test Wallet")).toHaveCount(0);
  // Proving again needs the same account.
  delete wallet.signer;
  await link(page);
  const keys = wallet.keys;
  wallet.keys = [generatedKey()];
  await act(page, "Test Wallet", "Verify again");
  await choose(page);
  await expect(dialog(page).getByText("Another account is selected")).toBeVisible();
  wallet.keys = keys;
  await choose(page);
  await sign(page);
  await expect(dialog(page).getByText("History read", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row(page, "Test Wallet")).toHaveCount(1);
});

test("a signature given after leaving is not used", async ({ page, baseURL }) => {
  const wallet = await installWallet(page);
  await open(page, baseURL, "left");
  let release = () => {};
  wallet.hold = new Promise((done) => {
    release = done;
  });
  let links = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/wallets")) links += 1;
  });
  await connect(page);
  await choose(page);
  await sign(page);
  await expect(dialog(page).getByText("Sign in Test Wallet")).toBeVisible();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page).getByRole("button", { name: "Test Wallet" })).toBeVisible();
  release();
  // Asking anew is answered, so the first answer had its chance.
  delete wallet.hold;
  await choose(page);
  await expect(dialog(page).getByRole("button", { name: "Sign message" })).toBeVisible();
  expect(links).toBe(0);
});

test("every refusal of the link is said", async ({ page, baseURL }) => {
  await installWallet(page);
  await open(page, baseURL, "answers");
  let answer = error(410, "wallet_challenge_expired");
  await page.route("**/api/wallets", (route) =>
    route.request().method() === "POST" ? route.fulfill(answer) : route.fallback(),
  );
  await connect(page);
  await choose(page);
  for (const [next, title] of [
    [error(410, "wallet_challenge_expired"), "The message expired"],
    [error(422, "contract_wallet"), "Smart contract wallets aren't supported yet"],
    [error(409, "wallet_limit_reached"), "You have the most wallets allowed"],
    [error(503, "unavailable", "Wallets are resting."), "That didn't work"],
  ] as const) {
    answer = next;
    await sign(page);
    await expect(dialog(page).getByText(title)).toBeVisible();
  }
});

test("a limit holds signing until it ends", async ({ page, baseURL }) => {
  await installWallet(page);
  await open(page, baseURL, "hold");
  await page.route("**/api/wallets/challenges", (route) =>
    route.fulfill({
      status: 429,
      headers: { "Retry-After": "2" },
      json: { error: { code: "rate_limited", message: "Slow down.", retry_after_seconds: 2 } },
    }),
  );
  await connect(page);
  await choose(page);
  await sign(page);
  await expect(dialog(page).getByText("Slow down.")).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Sign message" })).toBeDisabled();
  await page.unroute("**/api/wallets/challenges");
  await sign(page);
  await expect(dialog(page).getByText("History read", { exact: true })).toBeVisible();
});

test("reading shows its progress, an outage and an address without history", async ({
  page,
  baseURL,
}) => {
  await installWallet(page);
  await open(page, baseURL, "reading");
  const sync = { as_of_ms: Date.now(), from_ms: Date.now() - 1, empty: false };
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  let step = 0;
  await page.route("**/api/wallets/*/sync", async (route) => {
    step += 1;
    if (step === 1) return route.fulfill({ json: { ...sync, complete: false, progress_pct: 40 } });
    if (step === 2) {
      await held;
      return route.fulfill(error(503, "venue_unavailable", "Hyperliquid can't be reached."));
    }
    return route.fulfill({ json: { ...sync, complete: true, progress_pct: 100, empty: true } });
  });
  await connect(page);
  await choose(page);
  await sign(page);
  const bar = dialog(page).getByRole("progressbar", { name: "Reading Hyperliquid history" });
  await expect(bar).toHaveAttribute("aria-valuenow", "40");
  release();
  await expect(dialog(page).getByText("Hyperliquid can't be reached.")).toBeVisible();
  await dialog(page).getByRole("button", { name: "Try again" }).click();
  await expect(dialog(page).getByText("No Hyperliquid history yet")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row(page, "Test Wallet")).toContainText("No Hyperliquid history yet");
});

test(
  "without a wallet the dialog says what to do, on a phone too",
  PHONE,
  async ({ page, baseURL }) => {
    await open(page, baseURL, "none");
    await connect(page);
    await expect(dialog(page).getByText("No wallet found in this browser")).toBeVisible();
    await expect(dialog(page).getByRole("button", { name: "Wallet app" })).toBeVisible();
    await dialog(page).getByRole("button", { name: "Look again" }).click();
    await expect(dialog(page).getByText("Still no wallet found")).toBeAttached();
    expect(await fitsViewport(page)).toBe(true);
  },
);

test("several accounts of one wallet are connected one after the other", async ({
  page,
  baseURL,
}) => {
  const keys: Key[] = [generatedKey(), generatedKey(), generatedKey()];
  await installWallet(page, keys);
  await open(page, baseURL, "several");
  await connect(page);
  await choose(page);
  await expect(dialog(page).getByRole("radio")).toHaveCount(3);
  await expect(dialog(page).getByRole("radio").first()).toBeChecked();
  await sign(page);
  // The next one follows by itself, or at once when asked to.
  await expect(dialog(page).getByRole("radio").nth(1)).toBeChecked();
  await expect(dialog(page).getByText("Connected as Test Wallet")).toBeVisible();
  await sign(page);
  await dialog(page).getByRole("button", { name: "Next account" }).click();
  await expect(dialog(page).getByRole("radio").nth(2)).toBeChecked();
  await sign(page);
  await expect(dialog(page).getByText("History read", { exact: true })).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Next account" })).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(row(page, "Test Wallet")).toHaveCount(3);
});

test("one person's wallet is nobody else's, and other sites cannot link", async ({
  page,
  browser,
  baseURL,
}) => {
  await installWallet(page);
  await open(page, baseURL, "owner");
  await link(page);
  const mine = await (await page.request.get("/api/wallets")).json();
  const id = mine.wallets[0].id as string;
  const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
  const other = await browser.newContext(baseURL ? { baseURL } : {});
  await signUp(other.request, baseURL, "stranger");
  expect((await (await other.request.get("/api/wallets")).json()).wallets).toEqual([]);
  const headers = { Origin: origin };
  for (const response of [
    await other.request.post(`/api/wallets/${id}/sync`, { headers }),
    await other.request.patch(`/api/wallets/${id}`, { headers, data: { name: "Mine" } }),
    await other.request.delete(`/api/wallets/${id}`, { headers }),
  ]) {
    expect(response.status()).toBe(404);
  }
  // A message made for one account, rightly signed, is worth nothing to another.
  const key = generatedKey();
  const asked = await page.request.post("/api/wallets/challenges", {
    headers,
    data: { address: key.address, chain_id: 1 },
  });
  const challenge = await asked.json();
  const signature = personalSign(key, Buffer.from(challenge.message, "utf8"));
  const data = { challenge: challenge.id, signature, name: "Stolen" };
  expect((await other.request.post("/api/wallets", { headers, data })).status()).toBe(410);
  for (const path of ["/api/wallets", "/api/wallets/challenges", `/api/wallets/${id}/sync`]) {
    const response = await page.request.post(path, {
      headers: { Origin: "https://evil.example" },
      data,
    });
    expect(response.status()).toBe(403);
  }
  await other.close();
});

test("terminal Positions tab links a read-only wallet, shows margin health, positions and orders, and switches markets", async ({
  page,
  baseURL,
}) => {
  await installWallet(page);
  await signUp(page.request, baseURL, "termpos");
  await page.goto("/dashboard/terminal");
  await hydrated(page);

  const tools = page.getByRole("complementary", { name: "Tools" });
  await tools.getByRole("tab", { name: "Positions" }).click();
  const panel = tools.getByRole("tabpanel", { name: "Positions" });
  await expect(panel.getByText("No wallet connected")).toBeVisible();

  await panel.getByRole("button", { name: "Connect wallet" }).click();
  await choose(page);
  await sign(page);
  await expect(dialog(page).getByText("History read", { exact: true })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(dialog(page)).toHaveCount(0);

  // Margin health card and open positions appear.
  const margin = panel.getByRole("region", { name: "Margin health" });
  await expect(margin).toBeVisible();
  await expect(margin.getByText("Account value")).toBeVisible();
  await expect(margin.getByText("Withdrawable")).toBeVisible();
  await expect(panel.getByText("Entry").first()).toBeVisible();
  await expect(panel.getByText("Liq.").first()).toBeVisible();

  // Chart lines toggle works cleanly.
  const chartToggle = panel.getByRole("button", { name: "Chart lines" });
  await expect(chartToggle).toHaveAttribute("aria-pressed", "true");
  await chartToggle.click();
  await expect(chartToggle).toHaveAttribute("aria-pressed", "false");
  await chartToggle.click();
  await expect(chartToggle).toHaveAttribute("aria-pressed", "true");

  // Switching to Orders shows resting/trigger orders.
  await panel.getByRole("button", { name: /^Orders/ }).click();
  await expect(panel.getByText(/^(TP|SL|Limit) (Buy|Sell)$/).first()).toBeVisible();

  // Clicking a position switches the active chart market.
  await panel.getByRole("button", { name: /^Positions/ }).click();
  const nonCurrent = panel
    .locator("button:not([aria-current='true'])")
    .filter({ hasText: "Entry" })
    .first();
  if ((await nonCurrent.count()) > 0) {
    const label = ((await nonCurrent.textContent()) ?? "").split(/Long|Short/)[0]?.trim() ?? "";
    await nonCurrent.click();
    const active = panel.locator("button[aria-current='true']").filter({ hasText: "Entry" });
    await expect(active).toBeVisible();
    if (label) await expect(active).toContainText(label);
  }
});
