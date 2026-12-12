import type { Page, TestInfo } from "@playwright/test";
import {
  expect,
  expectRequestAbort,
  fitsViewport,
  hydrated,
  openTerminal,
  PHONE,
  signUp,
  test,
} from "./fixtures";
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
    await expect(page.getByRole("button", { name: "Start replay" })).toBeEnabled();
    const plot = await page.getByRole("figure").getByRole("application").boundingBox();
    if (!plot) throw new Error("The terminal chart has no plot.");
    const x = plot.x + plot.width * 0.4;
    const y = plot.y + plot.height * 0.4;
    if (isMobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    const hour = page.getByRole("combobox", { name: "Hour" });
    const pickedHour = await hour.locator("span").first().innerText();
    if (!isMobile) {
      await page.getByRole("button", { name: "Cancel selection" }).click();
      await page.mouse.click(x, y, { button: "right" });
      await expect(hour.locator("span").first()).toHaveText(pickedHour);
    }
    await capture(page, info, "picker");
    await page.getByRole("button", { name: "Start replay" }).click();
    await expect(page.getByRole("heading", { name: "SOL/USDC" })).toBeVisible();
    const at = Number(new URL(page.url()).searchParams.get("start_ms"));
    expect(pickedHour).toContain(new Date(at).toISOString().slice(11, 13));
    await expect(page.locator("time")).toHaveAttribute("datetime", new Date(at).toISOString());
    await page.getByRole("button", { name: "Change start" }).click();
    const chooser = page.getByRole("dialog", { name: "Choose a start time" });
    await expect(chooser.getByRole("heading", { name: "Available in this window" })).toBeVisible();
    await chooser.getByRole("button", { name: "Today", exact: true }).click();
    await chooser.getByRole("button", { name: "Yesterday", exact: true }).click();
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    await chooser.getByRole("button", { name: "Date (UTC)" }).click();
    const calendar = page.getByRole("dialog", { name: "Date (UTC) calendar" });
    await expect(calendar.locator(`[data-present] [data-date="${yesterday}"]`)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await capture(page, info, "calendar");
    await calendar.locator(`[data-present] [data-date="${yesterday}"]`).click();
    await chooser.getByRole("combobox", { name: "Hour" }).click();
    await page.getByRole("option", { name: "12", exact: true }).click();
    await chooser.getByRole("combobox", { name: "Minute" }).click();
    await page.getByRole("option", { name: "17", exact: true }).click();
    await chooser.getByRole("button", { name: "Start replay" }).click();
    await expect(page.locator("time")).toHaveAttribute("datetime", `${yesterday}T12:17:00.000Z`);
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
    await expect(page.getByRole("button", { name: "Next trade" })).toHaveCount(0);
    expect(await fitsViewport(page)).toBe(true);
  },
);

test(
  "replay from an owned opening fill, compare the net result and reopen the original trade",
  PHONE,
  async ({ page, baseURL, browser, isMobile }, info) => {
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
    expect(opening.next_trade).toBeNull();
    const nextTrade = page.getByRole("button", { name: "Next trade" });
    await expect(nextTrade).toHaveCount(0);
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
    const scales = page.getByRole("group", { name: "Interval", exact: true });
    const context = page.waitForResponse((r) => r.url().includes("chart_interval=1d"));
    await scales.getByRole("button", { name: "1d", exact: true }).click();
    const daily = await (await context).json();
    expect(daily.position.actual_net).toBeNull();
    expect(daily.chart.candles.length).toBeGreaterThan(50);
    expect(daily.chart.candles.at(-1).close).toEqual(opening.position.opening_price);
    await expect(page.getByRole("figure")).toHaveAccessibleName(/replay, 1d,/);
    await expect(page.locator("time")).toHaveAttribute(
      "datetime",
      new Date(source.opened_at_ms).toISOString(),
    );
    await scales.getByRole("button", { name: "1m", exact: true }).click();
    await page.getByRole("button", { name: "Playback speed, 1×" }).click();
    await page.getByRole("menuitemradio", { name: "4× · 0.5 s per candle" }).click();
    await page.getByRole("button", { name: "Next candle" }).click();
    await page.getByRole("button", { name: "Exit position" }).click();
    await expect(page.getByText("Actual net P&L", { exact: true })).toBeVisible();
    await expect(nextTrade).toBeEnabled();
    await expect(nextTrade).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Next candle" })).toHaveCount(0);
    await capture(page, info, "trade-result");
    const details = page.getByText("Execution details", { exact: true });
    await details.click();
    await expect(page.getByText("Fees paid", { exact: true })).toBeVisible();
    await details.click();
    const following = portfolio.trades.find(
      (t: { id: string }) => t.id === portfolio.closed_ids[1],
    );
    await expect(nextTrade).toHaveAccessibleDescription(new RegExp(following.asset));
    const subsequent = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/replay");
    if (isMobile) await nextTrade.tap();
    else await nextTrade.press("Enter");
    const fresh = await (await subsequent).json();
    expect(fresh.cursor_ms).toBe(following.opened_at_ms);
    expect(fresh.position.actual_net).toBeNull();
    expect(fresh.next_trade).toBeNull();
    const savedSpeed = page.getByRole("button", { name: "Playback speed, 4×" });
    await expect(savedSpeed).toBeEnabled();
    await expect(page.getByRole("button", { name: "Play replay" })).toBeEnabled();
    await expect(nextTrade).toHaveCount(0);
    await expect(page.getByText("Actual net P&L", { exact: true })).toHaveCount(0);
    const nextUrl = new URL(page.url());
    expect(nextUrl.searchParams.get("number")).toBe(String(following.replay_ref.number));
    expect(nextUrl.searchParams.get("wallet")).toBe(wallet);
    await page.reload();
    await savedSpeed.click();
    await expect(page.getByRole("menuitemradio", { name: "4× · 0.5 s per candle" })).toBeChecked();
    await page.getByRole("menuitemradio", { name: "2× · 1 s per candle" }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Playback speed, 2×" })).toBeEnabled();
    await page.getByRole("button", { name: "Exit position" }).click();
    await page.getByRole("link", { name: "View original trade" }).click();
    const detail = page.getByRole("dialog");
    await expect(detail).toBeVisible();
    const reopened = await detail
      .getByRole("link", { name: "Replay this trade" })
      .getAttribute("href");
    expect(reopened?.split("?")[1]).toEqual(nextUrl.search.slice(1));
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await expect(page.getByLabel("Search trades")).toHaveValue("");
    expect(
      await page.getByRole("table", { name: "Closed trades" }).getByRole("row").count(),
    ).toBeGreaterThan(2);
    expect(await fitsViewport(page)).toBe(true);
  },
);

test("a missing opening can be skipped and the last trade ends the sequence", async ({
  page,
  baseURL,
}) => {
  await installWallet(page);
  await signUp(page.request, baseURL, "replayend");
  await page.goto("/dashboard/portfolio");
  await hydrated(page);
  await connect(page);
  const portfolio = await (await page.request.get("/api/portfolio?period=all")).json();
  const byId = (id: string) => portfolio.trades.find((t: { id: string }) => t.id === id);
  const previous = byId(portfolio.closed_ids.at(-2));
  const last = byId(portfolio.closed_ids.at(-1));
  const query = new URLSearchParams({
    instrument: `${previous.asset}-PERP`,
    wallet: previous.replay_ref.wallet,
    number: String(previous.replay_ref.number),
    start_ms: String(Math.floor(previous.opened_at_ms / 60000) * 60000),
  });
  // Keep the real continuation but simulate the previous trade lacking minute coverage.
  const completed = await (await page.request.get(`/api/replay?${query}&step=1&exit=1`)).json();
  expect(completed.next_trade.number).toBe(last.replay_ref.number);
  await page.route(
    "**/api/replay?**",
    (route) =>
      route.fulfill({
        json: {
          ...completed,
          cursor_ms: previous.opened_at_ms,
          candles: [],
          ranges: [],
          position: null,
        },
      }),
    { times: 1 },
  );
  await page.goto(`/replay?${query}`);
  await expect(page.getByText("No playable history here")).toBeVisible();
  const next = page.getByRole("button", { name: "Next trade" });
  await next.click();
  await expect(page.locator("time")).toHaveAttribute(
    "datetime",
    new Date(last.opened_at_ms).toISOString(),
  );
  await page.getByRole("button", { name: "Exit position" }).click();
  await expect(page.getByText("End of this wallet’s trade history")).toBeVisible();
  await expect(next).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View original trade" })).toBeVisible();
});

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

test(
  "automatic playback pauses on an in-flight minute and reserves the last candle for exit",
  PHONE,
  async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "replayauto");
    const start = Math.floor(Date.now() / 60000) * 60000 - 3 * 60000;
    let release: (() => void) | undefined;
    await page.route("**/api/replay?**", async (route) => {
      if (new URL(route.request().url()).searchParams.get("step") === "1" && !release) {
        expectRequestAbort(route.request());
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      await route.continue().catch(() => {});
    });
    await page.goto(`/replay?instrument=SOL-USDC&start_ms=${start}`);
    await page.getByRole("button", { name: "Play replay" }).click();
    await expect.poll(() => !!release).toBe(true);
    const cancelled = page.waitForEvent(
      "requestfailed",
      (r) =>
        new URL(r.url()).searchParams.get("step") === "1" &&
        r.failure()?.errorText === "net::ERR_ABORTED",
    );
    await page.getByRole("button", { name: "Pause playback" }).click();
    release?.();
    await cancelled;
    await expect(page.locator("time")).toHaveAttribute("datetime", new Date(start).toISOString());
    await page.getByRole("button", { name: "Buy spot" }).click();
    await expect(page.getByRole("button", { name: "Exit position" })).toBeEnabled();
    await page.getByRole("button", { name: "Play replay" }).click();
    await expect(page.getByText("One candle remains for your exit.")).toBeVisible({
      timeout: 8000,
    });
    await expect(page.getByRole("button", { name: "Play replay" })).toBeDisabled();
    await expect(page.getByRole("heading", { name: "Replay result" })).toHaveCount(0);
    await page.getByRole("button", { name: "Exit position" }).click();
    await expect(page.getByRole("heading", { name: "Replay result" })).toBeVisible();
  },
);

test(
  "playback speed changes the next delay and keeps each minute in order",
  PHONE,
  async ({ page, baseURL }, info) => {
    await signUp(page.request, baseURL, "replayspeed");
    const now = Date.now();
    const start = Math.floor(now / 60000) * 60000 - 3600000;
    await page
      .context()
      .addCookies([{ name: "dexera_replay_speed", value: "unsupported", url: baseURL! }]);
    await page.clock.install({ time: now });
    const requested: number[] = [];
    let releaseFirst: (() => void) | undefined;
    await page.route("**/api/replay?**", async (route) => {
      const step = Number(new URL(route.request().url()).searchParams.get("step"));
      if (step) requested.push(step);
      if (step === 1)
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      await route.continue();
    });
    await page.goto(`/replay?instrument=SOL-PERP&start_ms=${start}`);
    const speed = page.getByRole("button", { name: /^Playback speed,/ });
    const atStep = (n: number) =>
      expect(page.locator("time")).toHaveAttribute(
        "datetime",
        new Date(start + n * 60000).toISOString(),
      );
    await atStep(0);
    await speed.click();
    await expect(page.getByRole("menuitemradio", { name: "1× · 2 s per candle" })).toBeChecked();
    await capture(page, info, "speed");
    expect(await fitsViewport(page)).toBe(true);
    await page.keyboard.press("Escape");
    await page.clock.pauseAt(now + 120000);
    await page.getByRole("button", { name: "Play replay" }).click();
    await speed.click();
    await page.getByRole("menuitemradio", { name: "2× · 1 s per candle" }).click();
    await page.clock.fastForward(999);
    expect(requested).toEqual([]);
    await page.clock.fastForward(1);
    await expect.poll(() => !!releaseFirst).toBe(true);
    await speed.click();
    await page.getByRole("menuitemradio", { name: "4× · 0.5 s per candle" }).click();
    await page.clock.fastForward(2000);
    await atStep(0);
    expect(requested).toEqual([1]);
    const intervals = page.getByRole("group", { name: "Interval", exact: true });
    await intervals.getByRole("button", { name: "1h", exact: true }).click();
    await expect(page.getByRole("figure")).toHaveAccessibleName(/replay, 1h,/);
    await expect(page.getByRole("button", { name: "Pause playback" })).toBeEnabled();
    releaseFirst?.();
    await atStep(1);
    await page.clock.fastForward(499);
    expect(requested).toEqual([1]);
    await page.clock.fastForward(1);
    await atStep(2);
    await intervals.getByRole("button", { name: "1m", exact: true }).click();
    await expect(page.getByRole("figure")).toHaveAccessibleName(/replay, 1m,/);
    await page.getByRole("button", { name: "Pause playback" }).click();
    await page.clock.fastForward(2000);
    expect(requested).toEqual([1, 2]);
    await page.getByRole("button", { name: "Next candle" }).click();
    await atStep(3);
    await expect(speed).toHaveAccessibleName("Playback speed, 4×");
    expect(requested).toEqual([1, 2, 3]);
  },
);

test("a playback outage leaves the decision paused until the trader retries", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "autofailure");
  const start = Math.floor(Date.now() / 60000) * 60000 - 3600000;
  let attempts = 0;
  await page.route("**/api/replay?**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("step") !== "1" || ++attempts > 1) {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 503,
      json: { error: { code: "unavailable", message: "Historical data is unavailable." } },
    });
  });
  await page.goto(`/replay?instrument=SOL-PERP&start_ms=${start}`);
  await page.getByRole("button", { name: "Play replay" }).click();
  await expect(
    page.getByRole("complementary", { name: "Replay controls" }).getByRole("alert"),
  ).toContainText("Historical data is unavailable.");
  await expect(page.locator("time")).toHaveAttribute("datetime", new Date(start).toISOString());
  await expect(page.getByRole("button", { name: "Play replay" })).toBeDisabled();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("time")).toHaveAttribute(
    "datetime",
    new Date(start + 60000).toISOString(),
  );
  await expect(page.getByRole("button", { name: "Play replay" })).toBeEnabled();
  expect(attempts).toBe(2);
});

test(
  "chart intervals keep the decision minute, chart studies and minute fills",
  PHONE,
  async ({ page, baseURL, isMobile }, info) => {
    await signUp(page.request, baseURL, "replayinterval");
    const start = Math.floor(Date.now() / 86400000) * 86400000 - 43 * 60000;
    const reads: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      const interval = url.searchParams.get("chart_interval");
      if (interval) reads.push(interval);
    });
    await page.goto(`/replay?instrument=SOL-USDC&start_ms=${start}`);
    const figure = page.getByRole("figure");
    const time = page.locator("time");
    const choose = (name: string) =>
      page
        .getByRole("group", { name: "Interval", exact: true })
        .getByRole("button", { name, exact: true });
    await figure.getByRole("button", { name: "Indicators" }).click();
    const picker = page.getByRole("dialog", { name: "Indicators" });
    await picker.getByRole("combobox", { name: "Search indicators" }).fill("rsi");
    await picker.getByRole("option", { name: /Relative strength index/ }).click();
    await page.getByRole("button", { name: "Buy spot" }).click();
    const entered = new Date(start + 60000).toISOString();
    await expect(time).toHaveAttribute("datetime", entered);
    const ticket = page.getByRole("complementary", { name: "Replay controls" });
    await expect(ticket.getByRole("button", { name: "Exit position" })).toBeEnabled();
    const position = await ticket.locator("dl").innerText();
    for (const interval of ["15m", "1h", "4h", "1d", "1m", "1h"]) {
      if (isMobile) await choose(interval).tap();
      else if (interval === "15m") await choose("1m").press("ArrowRight");
      else await choose(interval).click();
      await expect(figure).toHaveAccessibleName(new RegExp(`replay, ${interval},`));
      await expect(choose(interval)).toHaveAttribute("aria-pressed", "true");
      await expect(figure.getByText("RSI 14", { exact: true })).toBeVisible();
      await expect(time).toHaveAttribute("datetime", entered);
      expect(await ticket.locator("dl").innerText()).toBe(position);
      await expect(ticket.getByText("Long · 1 SOL", { exact: true })).toBeVisible();
    }
    expect(reads).toEqual(["15m", "1h", "4h", "1d"]);
    expect(await fitsViewport(page)).toBe(true);
    await page.getByRole("button", { name: "Next minute" }).click();
    await expect(time).toHaveAttribute("datetime", new Date(start + 120000).toISOString());
    await capture(page, info, "interval");
    const exit = page.waitForResponse((r) => r.url().includes("exit=1"));
    await page.getByRole("button", { name: "Exit position" }).click();
    const closed = await (await exit).json();
    expect(closed.cursor_ms).toBe(start + 180000);
    expect(closed.position.exit_price).toBeGreaterThan(0);
    await choose("1m").click();
    await expect(page.getByRole("heading", { name: "Replay result" })).toBeVisible();
    await expect(figure).toHaveAccessibleName(/replay, 1m,/);
  },
);

test("an unavailable scale keeps the last chart and a late response cannot replace it", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "replayscale");
  const start = Math.floor(Date.now() / 3600000) * 3600000 - 3600000;
  await page.goto(`/replay?instrument=SOL-PERP&start_ms=${start}`);
  const figure = page.getByRole("figure");
  const choose = (name: string) =>
    page
      .getByRole("group", { name: "Interval", exact: true })
      .getByRole("button", { name, exact: true });
  await page.route(
    "**/api/replay?**chart_interval=1h*",
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { code: "unavailable", message: "Historical prices are unavailable." } },
      }),
    { times: 1 },
  );
  await choose("1h").click();
  await expect(
    page.getByRole("region", { name: "Historical price chart" }).getByRole("alert"),
  ).toContainText("Historical prices are unavailable.");
  await expect(figure).toHaveAccessibleName(/replay, 1m,/);
  await page.getByRole("button", { name: "Retry 1h" }).click();
  await expect(figure).toHaveAccessibleName(/replay, 1h,/);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/replay?**chart_interval=4h*", async (route) => {
    await pending;
    await route.continue();
  });
  const inFlight = page.waitForRequest((r) => r.url().includes("chart_interval=4h"));
  await choose("4h").click();
  const request = await inFlight;
  expectRequestAbort(request);
  await choose("1m").click();
  release();
  await expect(figure).toHaveAccessibleName(/replay, 1m,/);
  await expect(page.locator("time")).toHaveAttribute("datetime", new Date(start).toISOString());
});
