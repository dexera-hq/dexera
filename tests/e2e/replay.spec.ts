import type { Page, TestInfo } from "@playwright/test";
import { expect, fitsViewport, hydrated, openTerminal, PHONE, signUp, test } from "./fixtures";
import { connect, installWallet } from "./wallet";

async function capture(page: Page, info: TestInfo, name: string) {
  const reduced = await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
    const ticket = page.getByRole("complementary", { name: "Replay controls" });
    if (await ticket.count()) {
      // The digit wheels can still be settling when the result first becomes readable.
      let previous: Buffer | undefined;
      await expect
        .poll(
          async () => {
            const shot = await ticket.screenshot({ animations: "disabled" });
            const settled = previous?.equals(shot) ?? false;
            previous = shot;
            return settled;
          },
          { intervals: [120] },
        )
        .toBe(true);
    }
    await info.attach(`${name}-${theme}`, {
      body: await page.screenshot({ animations: "disabled", fullPage: true }),
      contentType: "image/png",
    });
  }
  await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
}

test(
  "replay from the spot chart without a wallet, one closed candle at a time",
  PHONE,
  async ({ page, baseURL, isMobile }, info) => {
    await signUp(page.request, baseURL, "replayspot");
    await openTerminal(page, "?instrument=SOL-USDC&interval=1m");
    await page.getByRole("button", { name: "Replay", exact: true }).click();
    await expect(page.getByRole("button", { name: "Start replay" })).toBeDisabled();
    const plot = await page.getByRole("figure").getByRole("application").boundingBox();
    if (!plot) throw new Error("The terminal chart has no plot.");
    const x = plot.x + plot.width * 0.4;
    const y = plot.y + plot.height * 0.4;
    if (isMobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    const picked = page.getByLabel("Starting minute (UTC)");
    await expect(picked).not.toHaveValue("");
    const minute = await picked.inputValue();
    if (!isMobile) {
      await page.getByRole("button", { name: "Cancel selection" }).click();
      await page.mouse.click(x, y, { button: "right" });
      await expect(picked).toHaveValue(minute);
    }
    await capture(page, info, "picker");
    await page.getByRole("button", { name: "Start replay" }).click();
    await expect(page.getByRole("heading", { name: "SOL/USDC" })).toBeVisible();
    await expect(page.locator("time")).toHaveAttribute(
      "datetime",
      new Date(`${minute}:00Z`).toISOString(),
    );
    await page.getByRole("button", { name: "Change start" }).click();
    await expect(page.getByRole("heading", { name: "Available in this window" })).toBeVisible();
    const at = Math.floor(Date.now() / 3600000) * 3600000 - 3600000;
    await page.getByLabel("Starting minute (UTC)").fill(new Date(at).toISOString().slice(0, 16));
    await page.getByRole("button", { name: "Start replay" }).click();
    const endpoint = (url: string) => new URL(url).pathname === "/api/replay";
    await expect(page.getByRole("button", { name: "Buy spot" })).toBeEnabled();
    await expect(page.getByText("Live prices", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Enter short" })).toHaveCount(0);
    const before = page.locator("time");
    const stamp = await before.getAttribute("datetime");
    await page.getByRole("button", { name: "Costs & fills" }).click();
    await expect(page.getByRole("dialog")).toContainText("0.02%");
    await expect(page.getByRole("dialog")).toContainText("0.05%");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("n");
    await expect(before).not.toHaveAttribute("datetime", stamp!);
    const response = page.waitForResponse((r) => endpoint(r.url()) && r.url().includes("entered="));
    await page.getByRole("button", { name: "Buy spot" }).click();
    const frame = await (await response).json();
    expect(frame.position.actual_net).toBeNull();
    expect(
      frame.candles.every((c: { time_ms: number }) => c.time_ms + 60000 <= frame.cursor_ms),
    ).toBe(true);
    await expect(page.getByRole("button", { name: "Exit position" })).toBeEnabled();
    await capture(page, info, "spot");
    await page.getByRole("button", { name: "Exit position" }).click();
    await expect(page.getByRole("heading", { name: "Replay result" })).toBeVisible();
    await expect(page.getByText("Actual net P&L", { exact: true })).toHaveCount(0);
    expect(await fitsViewport(page)).toBe(true);
  },
);

test(
  "replay from an owned opening fill, compare the net result and reopen the original trade",
  PHONE,
  async ({ page, baseURL, browser }, info) => {
    await installWallet(page);
    await signUp(page.request, baseURL, "replayperp");
    await page.goto("/dashboard/portfolio");
    await hydrated(page);
    await connect(page);
    const latest = page
      .getByRole("table", { name: "Closed trades" })
      .getByRole("button", { name: /^View .* trade/ })
      .first();
    await latest.click();
    const first = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/replay");
    await page.getByRole("link", { name: "Replay this trade" }).click();
    const opening = await (await first).json();
    const portfolio = await (await page.request.get("/api/portfolio?period=all")).json();
    const wallet = new URL(page.url()).searchParams.get("wallet");
    const number = Number(new URL(page.url()).searchParams.get("number"));
    const source = portfolio.trades.find(
      (t: { replay_ref: { wallet: string; number: number } }) =>
        t.replay_ref.wallet === wallet && t.replay_ref.number === number,
    );
    expect(opening.cursor_ms).toBe(source.opened_at_ms);
    expect(opening.position.opening_at_ms).toBe(source.opened_at_ms);
    expect(opening.position.opening_price).toBe(opening.candles.at(-1).close);
    expect(opening.position.net).toBe(-opening.position.fees);
    await expect(page.locator("time")).toHaveAttribute(
      "datetime",
      new Date(source.opened_at_ms).toISOString(),
    );
    await expect(page.getByText("Opening fill", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Exit position" })).toBeEnabled();
    await expect(page.getByText("Actual net P&L", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Cost basis", { exact: true })).toBeVisible();
    const path = page.url().split("?")[1];
    const other = await browser.newContext({ baseURL });
    try {
      await signUp(other.request, baseURL, "replayowner");
      expect((await other.request.get(`/api/replay?${path}`)).status()).toBe(404);
    } finally {
      await other.close();
    }
    await page.getByRole("button", { name: "Next candle" }).click();
    await page.getByRole("button", { name: "Exit position" }).click();
    await expect(page.getByText("Actual net P&L", { exact: true })).toBeVisible();
    await capture(page, info, "trade-result");
    await page.getByRole("link", { name: "View original trade" }).click();
    const detail = page.getByRole("dialog");
    await expect(detail).toBeVisible();
    const reopened = await detail
      .getByRole("link", { name: "Replay this trade" })
      .getAttribute("href");
    expect(reopened?.split("?")[1]).toEqual(path);
    expect(await fitsViewport(page)).toBe(true);
  },
);

test("replay retains the decision on outage and exposes gaps without revealing a later bar", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "replaygap");
  const start = Math.floor(Date.now() / 3600000) * 3600000 - 3600000;
  let outage = true;
  await page.route("**/api/replay?**", async (route) => {
    const url = new URL(route.request().url());
    if (outage && url.searchParams.get("step") === "1") {
      await route.fulfill({
        status: 503,
        json: { error: { code: "unavailable", message: "Historical prices are unavailable." } },
      });
    } else await route.continue();
  });
  await page.goto(`/replay?instrument=SOL-PERP&start_ms=${start}`);
  await page.getByRole("button", { name: "Enter short" }).click();
  await expect(
    page.getByRole("complementary", { name: "Replay controls" }).getByRole("alert"),
  ).toContainText("Historical prices are unavailable.");
  await expect(page.locator("time")).toHaveAttribute("datetime", new Date(start).toISOString());
  outage = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Short · 1 SOL", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Exit position" }).click();
  await expect(page.getByRole("heading", { name: "Replay result" })).toBeVisible();
  // Before the mock catalog was listed, its real adapter response contains no candles.
  await page.goto("/replay?instrument=SOL-PERP&start_ms=1609459200000");
  await expect(page.getByText("No playable history here", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next candle" })).toBeDisabled();
  await page.getByRole("button", { name: "Check recent history" }).click();
  await expect(page.getByRole("button", { name: "Enter short" })).toBeEnabled();
});
