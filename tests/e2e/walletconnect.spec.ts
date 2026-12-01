import type { Page } from "@playwright/test";
import { expect, fitsViewport, hydrated, PHONE, signUp, test } from "./fixtures";
import { installPhone } from "./relay";
import { generatedKey } from "./wallet";

const dialog = (page: Page) => page.getByRole("dialog");

async function scan(page: Page) {
  await dialog(page).getByRole("button", { name: "Wallet app" }).click();
  await expect(dialog(page).getByRole("img", { name: "Code for your wallet app" })).toBeVisible();
  const uri = await dialog(page).locator('a[href^="wc:"]').getAttribute("href");
  return uri!;
}

async function open(page: Page, baseURL: string | undefined) {
  await signUp(page.request, baseURL, "wapp");
  await page.goto("/dashboard/portfolio");
  await hydrated(page);
  await page.locator("main").getByRole("button", { name: "Connect wallet" }).click();
}

test(
  "a wallet app signs through the relay, is read, and its session ends",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    const outside: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).hostname !== "127.0.0.1") outside.push(request.url());
    });
    const app = await installPhone(page, generatedKey());
    await open(page, baseURL);
    const uri = await scan(page);
    expect(await fitsViewport(page)).toBe(true);
    await testInfo.attach("code", { body: await page.screenshot(), contentType: "image/png" });
    await app.pair(uri);
    await dialog(page).getByRole("button", { name: "Sign message" }).click();
    await expect(dialog(page).getByText("History read", { exact: true })).toBeVisible();
    // One method proposed, one asked: there is nothing here to trade or move funds with.
    expect(app.asked).toEqual(["personal_sign", "personal_sign"]);
    expect(app.message).toContain("This moves no funds and grants no permission");
    await expect.poll(() => app.sessions()).toBe(0);
    await expect.poll(() => app.sockets()).toBe(0);
    await dialog(page).getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("region", { name: "Performance", exact: true })).toBeVisible();
    // Nothing of it is left in the browser, and nobody but the relay's own hosts was told.
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("wc@2");
    expect(outside.filter((url) => !url.startsWith("https://verify.walletconnect.org/"))).toEqual(
      [],
    );
    await app.stop();
  },
);

test("a wallet app that declines says so, and a new code works", async ({ page, baseURL }) => {
  const app = await installPhone(page, generatedKey());
  app.reject = "session";
  await open(page, baseURL);
  await app.pair(await scan(page));
  await expect(dialog(page).getByText("Request cancelled")).toBeVisible();
  app.reject = "sign";
  await app.pair(await scan(page));
  await dialog(page).getByRole("button", { name: "Sign message" }).click();
  await expect(dialog(page).getByText("Request cancelled")).toBeVisible();
  app.reject = undefined;
  await dialog(page).getByRole("button", { name: "Sign message" }).click();
  await expect(dialog(page).getByText("History read", { exact: true })).toBeVisible();
  await app.stop();
});

test("an unreachable relay says the wallet app is offline", async ({ page, baseURL }) => {
  await page.routeWebSocket(/relay\.walletconnect\.org/, (socket) => socket.close());
  await page.route(/walletconnect\.org/, (route) => route.abort());
  await open(page, baseURL);
  await dialog(page).getByRole("button", { name: "Wallet app" }).click();
  await expect(dialog(page).getByText("Wallet app is offline")).toBeVisible({ timeout: 25_000 });
});
