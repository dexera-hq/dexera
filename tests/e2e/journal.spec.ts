import type { Page, Route } from "@playwright/test";
import { expect, fitsViewport, hydrated, PHONE, signUp, test } from "./fixtures";
import { connect, installWallet } from "./wallet";

const entryRoute = "**/api/journal/*/*";
const editor = (page: Page) => page.getByRole("region", { name: "Trade journal", exact: true });
async function open(page: Page, baseURL: string | undefined, label: string) {
  await signUp(page.request, baseURL, label);
  await installWallet(page);
  await page.goto("/dashboard/portfolio");
  await hydrated(page);
  await connect(page);
  const trades = page.getByRole("table", { name: "Closed trades", exact: true });
  await expect(trades).toBeVisible();
  await trades
    .getByRole("button", { name: /^View .* trade/ })
    .first()
    .click();
  await expect(editor(page).getByRole("textbox", { name: "Notes", exact: true })).toBeEnabled();
}
async function tab(page: Page) {
  await page
    .getByRole("group", { name: "History view", exact: true })
    .getByRole("button", { name: "Journal", exact: true })
    .click();
}
const fail = (status: number) => (route: Route) =>
  route.request().method() === "PUT"
    ? route.fulfill({
        status,
        json: {
          error: {
            code: status === 429 ? "rate_limited" : "unavailable",
            message:
              status === 429
                ? "You're saving journal entries quickly. Give it a moment."
                : "Your trading journal is unavailable. Try again later.",
            ...(status === 429 ? { retry_after_seconds: 2 } : {}),
          },
        },
      })
    : route.continue();

test(
  "private trade notes and tags survive reload, can be found and can be deleted",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    await open(page, baseURL, "jnotes");
    const journal = editor(page);
    const notes = journal.getByRole("textbox", { name: "Notes", exact: true });
    const text = "Wait for confirmation.\nLesson: <script> is plain text, never markup.";
    await notes.fill(text);
    const tags = journal.getByRole("textbox", { name: "Tags", exact: true });
    for (const tag of ["Breakout", "FOMO"]) {
      await tags.fill(tag);
      await tags.press("Enter");
    }
    await journal.getByRole("button", { name: "Save entry", exact: true }).click();
    await expect(journal.getByText("Saved", { exact: true })).toBeVisible();
    await testInfo.attach("journal-editor", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await tab(page);
    const table = page.getByRole("table", { name: "Trading journal", exact: true });
    await expect(table).toContainText(text);
    await expect(table.locator("script")).toHaveCount(0);
    const search = page.getByRole("searchbox", { name: "Search journal" });
    await search.fill("no-such-tag");
    await expect(page.getByText("No matching entries", { exact: true })).toBeVisible();
    await search.fill("fomo");
    await expect(table).toBeVisible();
    await testInfo.attach("journal-list", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await page.reload();
    await tab(page);
    await table.getByRole("button", { name: /^Review .* trade/ }).click();
    await expect(notes).toHaveValue(text);
    const discard = page.getByRole("dialog", {
      name: "Discard unsaved journal changes?",
      exact: true,
    });
    await tags.fill("Pending review");
    await tags.press("Escape");
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "Keep editing" }).click();
    await expect(
      journal.getByRole("button", { name: "Remove Pending review", exact: true }),
    ).toBeVisible();
    await notes.fill("An unsaved draft");
    await page.keyboard.press("Escape");
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "Keep editing" }).click();
    await expect(notes).toHaveValue("An unsaved draft");
    await expect(notes).toBeFocused();
    await journal.getByRole("button", { name: "Save entry", exact: true }).click();
    await expect(journal.getByText("Saved", { exact: true })).toBeVisible();
    await journal.getByRole("button", { name: "Delete entry", exact: true }).click();
    const deletion = page.getByRole("dialog", { name: "Delete journal entry", exact: true });
    await deletion.getByRole("button", { name: "Delete entry", exact: true }).click();
    await expect(deletion).toBeHidden();
    await expect(notes).toHaveValue("");
    await expect(notes).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByText("No journal entries yet", { exact: true })).toBeVisible();
    await expect(
      page
        .getByRole("group", { name: "History view", exact: true })
        .getByRole("button", { name: "Journal", exact: true }),
    ).toBeFocused();
    await page.getByRole("button", { name: "View ETH trades", exact: true }).click();
    const historySearch = page.getByRole("searchbox", { name: "Search trades", exact: true });
    await expect(historySearch).toHaveValue("ETH");
    await expect(historySearch).toBeFocused();
    await expect(page.getByRole("table", { name: "Closed trades", exact: true })).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
  },
);

test(
  "failed saves retain drafts, conflicts reload explicitly and a limit counts down",
  PHONE,
  async ({ page, baseURL }) => {
    await open(page, baseURL, "jerror");
    const journal = editor(page);
    const notes = journal.getByRole("textbox", { name: "Notes", exact: true });
    const save = journal.getByRole("button", { name: "Save entry", exact: true });
    await notes.fill("Keep this draft after an outage");
    const outage = fail(503);
    await page.route(entryRoute, outage);
    await save.click();
    await expect(
      journal.getByText("Your trading journal is unavailable. Try again later.", { exact: true }),
    ).toBeVisible();
    await expect(notes).toHaveValue("Keep this draft after an outage");
    await expect(save).toBeDisabled();
    await page.unroute(entryRoute, outage);
    await journal.getByRole("button", { name: "Discard draft and reload" }).click();
    await expect(save).toBeEnabled();
    const portfolio = await (await page.request.get("/api/portfolio?period=all")).json();
    const trade = portfolio.trades.find(
      (trade: { id: string }) => trade.id === portfolio.filtered_ids[0],
    );
    const path = `/api/journal/${trade.wallet_id}/${trade.trade_number}`;
    const headers = { Origin: new URL(baseURL!).origin };
    const remote = await page.request.put(path, {
      headers,
      data: { version: null, notes: "Saved in another browser", tags: [] },
    });
    expect(remote.status()).toBe(200);
    await notes.fill("My conflicting draft");
    await save.click();
    await expect(journal.getByText(/changed elsewhere/)).toBeVisible();
    await expect(notes).toHaveValue("My conflicting draft");
    await journal.getByRole("button", { name: "Discard draft and reload" }).click();
    await expect(notes).toHaveValue("Saved in another browser");
    await notes.fill("After the cooldown");
    const limited = fail(429);
    await page.route(entryRoute, limited);
    await save.click();
    await expect(save).toBeDisabled();
    await expect(notes).toHaveValue("After the cooldown");
    await page.unroute(entryRoute, limited);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(journal.getByText("Saved", { exact: true })).toBeVisible();
    const entry = await (await page.request.get(path)).json();
    expect(
      (
        await page.request.put(path, {
          headers,
          data: { version: entry.entry.version, notes: "A newer saved entry", tags: [] },
        })
      ).status(),
    ).toBe(200);
    await journal.getByRole("button", { name: "Delete entry", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Delete journal entry" })
      .getByRole("button", { name: "Delete entry", exact: true })
      .click();
    await expect(journal.getByText(/changed elsewhere/)).toBeVisible();
    await expect(notes).toHaveValue("After the cooldown");
    await expect(notes).toBeFocused();
    await journal.getByRole("button", { name: "Discard draft and reload" }).click();
    await expect(notes).toHaveValue("A newer saved entry");
  },
);

test("journal routes protect sessions, origins, ownership and validated content", async ({
  page,
  baseURL,
  browser,
}) => {
  expect((await page.request.get("/api/journal")).status()).toBe(401);
  await open(page, baseURL, "jowner");
  const portfolio = await (await page.request.get("/api/portfolio?period=all")).json();
  const trade = portfolio.trades.find(
    (trade: { id: string }) => trade.id === portfolio.filtered_ids[0],
  );
  const path = `/api/journal/${trade.wallet_id}/${trade.trade_number}`;
  const headers = { Origin: new URL(baseURL!).origin };
  const data = { version: null, notes: "Private review", tags: ["Review"] };
  expect(
    (
      await page.request.put(path, { headers: { Origin: "https://elsewhere.invalid" }, data })
    ).status(),
  ).toBe(403);
  expect(
    (
      await page.request.put(path, { headers, data: { ...data, notes: "x".repeat(2001) } })
    ).status(),
  ).toBe(400);
  expect(
    (
      await page.request.put(path, { headers, data: { ...data, trade: { net_pnl: "999.00" } } })
    ).status(),
  ).toBe(400);
  const concurrent = await Promise.all([
    page.request.put(path, { headers, data }),
    page.request.put(path, { headers, data: { ...data, notes: "Other review" } }),
  ]);
  expect(concurrent.map((response) => response.status()).sort()).toEqual([200, 409]);
  const other = await browser.newContext();
  await signUp(other.request, baseURL, "jother");
  expect((await other.request.get(`${baseURL}${path}`)).status()).toBe(404);
  expect((await other.request.put(`${baseURL}${path}`, { headers, data })).status()).toBe(404);
  expect(await (await other.request.get(`${baseURL}/api/journal`)).json()).toEqual({ entries: [] });
  await other.close();
});

test("journal forms keep long notes and tags within responsive themes", async ({
  page,
  baseURL,
}, testInfo) => {
  await open(page, baseURL, "jlayout");
  const journal = editor(page);
  const notes = journal.getByRole("textbox", { name: "Notes", exact: true });
  await notes.fill("A long journal note. ".repeat(50));
  const tags = journal.getByRole("textbox", { name: "Tags", exact: true });
  await tags.fill("W".repeat(24));
  await tags.press("Enter");
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [theme, accent] of [
      ["dark", "neutral"],
      ["light", "blue"],
    ]) {
      await page.locator("html").evaluate(
        (node, settings) => {
          node.setAttribute("data-theme", settings[0]!);
          node.setAttribute("data-accent", settings[1]!);
        },
        [theme!, accent!],
      );
      await expect(journal.getByRole("button", { name: "Save entry", exact: true })).toBeVisible();
      expect(await fitsViewport(page)).toBe(true);
      const bounds = await notes.boundingBox();
      expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width).toBeTruthy();
      await testInfo.attach(`journal-${width}-${theme}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
  }
});
