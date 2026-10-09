import type { APIRequestContext, Page } from "@playwright/test";
import { expect, fitsViewport, hydrated, latestCode, test } from "./fixtures";

const address = (label: string) =>
  `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

/** Signs a new account in through the web routes; the session cookie lands in the context. */
async function signIn(request: APIRequestContext, baseURL: string, label: string) {
  const email = address(label);
  const headers = { Origin: baseURL };
  expect((await request.post("/api/auth/code", { data: { email }, headers })).status()).toBe(202);
  const code = await latestCode(email);
  const session = await request.post("/api/auth/session", { data: { email, code }, headers });
  expect(session.status()).toBe(200);
}

async function openTerminal(page: Page, query = "") {
  await page.goto(`/dashboard/terminal${query}`);
  await hydrated(page);
  // The first stream update fills the price and marks the connection live.
  await expect(page.getByRole("status").getByText("Live prices")).toBeVisible();
  await expect(page.getByRole("figure").locator("canvas").first()).toBeVisible();
}

test("the dashboard requires sign in and returns to the page afterwards", async ({ page }) => {
  await page.goto("/dashboard/terminal?instrument=ETH-PERP&interval=4h");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);
  await hydrated(page);
  const email = address("gate");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await page.keyboard.type(await latestCode(email));
  await expect(page).toHaveURL(/\/dashboard\/terminal/);
  await expect(page.getByRole("status").getByText("Live prices")).toBeVisible();

  // The old address and a bare /dashboard both end up in the right place.
  await page.goto("/sign-in");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard\/terminal/);
});

test("signing out of the dashboard returns to sign in", async ({ page, baseURL }, testInfo) => {
  await signIn(page.request, baseURL ?? "", "leave");
  await openTerminal(page);
  if (testInfo.project.name.startsWith("mobile")) {
    await page
      .getByRole("button", { name: /^Account menu/ })
      .filter({ visible: true })
      .click();
  } else {
    await page
      .getByRole("complementary", { name: "Dashboard" })
      .getByRole("button", { name: /^Account menu/ })
      .click();
  }
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/dashboard/terminal");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fterminal/);
});

test("the terminal charts simulated market data and streams live updates", async ({
  page,
  baseURL,
}, testInfo) => {
  await signIn(page.request, baseURL ?? "", "chart");
  await openTerminal(page);
  await expect(page).toHaveURL(/instrument=BTC-PERP&interval=1h/);
  const price = page.locator("header p[data-value]");
  // The stream can report live a moment before the first ticker arrives.
  await expect(price).toHaveAttribute("data-value", /\d{2},\d{3}\.\d/);
  const first = await price.getAttribute("data-value");
  await expect(price).not.toHaveAttribute("data-value", first ?? "", { timeout: 5_000 });
  expect(await fitsViewport(page)).toBe(true);
  await testInfo.attach("terminal", { body: await page.screenshot(), contentType: "image/png" });

  const candles = page.waitForResponse(
    (response) =>
      response.url().includes("/api/market/candles") && response.url().includes("interval=15m"),
  );
  await page.getByRole("button", { name: "15m", exact: true }).click();
  expect((await candles).status()).toBe(200);
  await expect(page).toHaveURL(/interval=15m/);

  // The market button opens a search over every instrument, narrowed by type.
  await page.getByRole("button", { name: /^Market: BTC perpetual/ }).click();
  const search = page.getByRole("dialog", { name: "Market search" });
  await search.getByRole("radio", { name: "Spot", exact: true }).click();
  await expect(search.getByRole("option", { name: /BTC-USDC/ })).toBeVisible();
  await expect(search.getByRole("option", { name: /SOL-PERP/ })).toBeHidden();
  await search.getByRole("radio", { name: "All", exact: true }).click();
  await search.getByRole("combobox", { name: "Search markets" }).fill("solana perp");
  await search.getByRole("option", { name: /SOL-PERP/ }).click();
  await expect(search).toBeHidden();
  await expect(page).toHaveURL(/instrument=SOL-PERP/);
  await expect(page.getByRole("status").getByText("Live prices")).toBeVisible();

  await expect(
    page.getByRole("textbox", { name: "Message Hexi about SOL perpetual" }),
  ).toBeVisible();
});

test("the assistant answers with cited evidence and declines signals", async ({
  page,
  baseURL,
}, testInfo) => {
  await signIn(page.request, baseURL ?? "", "assistant");
  await openTerminal(page, "?instrument=ETH-PERP&interval=1h");
  // The signed-in account sits in the sidebar (desktop) or the top bar (phones).
  await expect(
    page.getByRole("button", { name: /^Account menu/ }).filter({ visible: true }),
  ).toBeVisible();
  // Hexi greets an empty conversation, its avatar's eyes following the pointer.
  await expect(page.getByRole("heading", { name: "Hi, I'm Hexi" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Hexi" })).toBeVisible();
  await page.getByRole("button", { name: "Summarize the market" }).click();
  // The assistant reasons and gathers evidence before it answers, as a model with tools does,
  // and its avatar acts it out: thinking dots first.
  const avatar = page.getByRole("log").locator("li svg[data-state]").last();
  await expect(avatar).toHaveAttribute("data-state", "thinking");
  await expect(page.getByText("Gathering evidence")).toBeVisible();
  await expect(page.getByText("Reading the last 48 1h candles")).toBeVisible();
  await expect(page.getByRole("status").getByText("Answer ready")).toBeAttached({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: /^Thought for/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Checked 3 sources" })).toBeVisible();
  // A finished reply winks, then comes to rest.
  await expect(avatar).toHaveAttribute("data-state", "idle", { timeout: 10_000 });
  // The person's messages carry their avatar.
  await expect(page.getByRole("log").getByRole("img", { name: /^assistant-/ })).toBeVisible();
  // Each [n] is a compact marker; hovering it (tapping on phones) shows the source in a card.
  const reveal = (name: RegExp) => {
    const marker = page.getByRole("button", { name }).first();
    return testInfo.project.name.startsWith("mobile") ? marker.tap() : marker.hover();
  };
  await reveal(/^Source 1: ETH-PERP 1h candles, last 48/);
  await expect(page.getByRole("tooltip")).toContainText("ETH-PERP 1h candles, last 48");
  await reveal(/^Source 3:/);
  // The previous card may still be fading out beside the new one.
  await expect(page.getByRole("tooltip").filter({ hasText: "Simulated newswire" })).toBeVisible();

  await page
    .getByRole("textbox", { name: "Message Hexi about ETH perpetual" })
    .fill("Should I buy now?");
  await page.keyboard.press("Enter");
  await expect(page.getByText("I can't tell you whether to buy or sell.")).toBeVisible({
    timeout: 15_000,
  });
  // Stop shows only while a reply streams; there is no button to clear the conversation.
  await expect(page.getByRole("button", { name: "Stop" })).toBeHidden();
  expect(await fitsViewport(page)).toBe(true);
});

test("the dashboard opens on the terminal with section navigation", async ({
  page,
  baseURL,
}, testInfo) => {
  await signIn(page.request, baseURL ?? "", "nav");
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard\/terminal/);
  await hydrated(page);
  if (testInfo.project.name.startsWith("mobile")) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.getByRole("dialog", { name: "Dashboard" });
    await expect(drawer.getByRole("link", { name: "Terminal" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await drawer.getByRole("link", { name: "Terminal" }).click();
    await expect(drawer).toBeHidden();
  } else {
    const sidebar = page.getByRole("complementary", { name: "Dashboard" });
    await expect(sidebar.getByRole("link", { name: "Terminal" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(sidebar.getByRole("button", { name: /^Account menu/ })).toBeVisible();
    // Collapsing persists across reloads through the preference cookie.
    await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
    await page.reload();
    await expect(sidebar.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Terminal" })).toBeVisible();
    await sidebar.getByRole("button", { name: "Expand sidebar" }).click();
  }
  expect(await fitsViewport(page)).toBe(true);
});

test("terminal routes validate input, require a session and refuse cross-site requests", async ({
  page,
  baseURL,
}) => {
  const { request } = page;
  for (const path of [
    "/api/market/instruments",
    "/api/market/candles?instrument=BTC-PERP&interval=1h",
    "/api/market/stream?instrument=BTC-PERP&interval=1h",
  ]) {
    const signedOut = await request.get(path);
    expect(signedOut.status(), path).toBe(401);
    expect((await signedOut.json()).error.code).toBe("unauthenticated");
  }

  const question = {
    messages: [{ role: "user", content: "Hi" }],
    context: { instrument: "BTC-PERP", interval: "1h" },
  };
  const signedOut = await request.post("/api/assistant", {
    data: question,
    headers: { Origin: baseURL ?? "" },
  });
  expect(signedOut.status()).toBe(401);
  expect((await signedOut.json()).error.code).toBe("unauthenticated");
  const crossSite = await request.post("/api/assistant", {
    data: question,
    headers: { Origin: "https://evil.example" },
  });
  expect(crossSite.status()).toBe(403);

  // Signed in, malformed and unknown markets are refused. The browser sends the Secure
  // session cookie; Playwright's request client does not over local http.
  await signIn(request, baseURL ?? "", "routes");
  await page.goto("/login");
  const statuses = await page.evaluate(async () => {
    const status = async (path: string) => {
      const response = await fetch(path);
      return { status: response.status, body: await response.json() };
    };
    return {
      bad: await status("/api/market/candles?instrument=btc&interval=1h"),
      unknown: await status("/api/market/candles?instrument=XYZ-PERP&interval=1h"),
      instruments: await status("/api/market/instruments"),
    };
  });
  expect(statuses.bad.status).toBe(400);
  expect(statuses.unknown.status).toBe(404);
  expect(statuses.unknown.body.error.code).toBe("unknown_instrument");
  expect(statuses.instruments.status).toBe(200);
});
