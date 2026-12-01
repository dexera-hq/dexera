import type { Locator, Page } from "@playwright/test";
import { API_ERRORS } from "../../packages/api-client/src/index";
import { expect, fitsViewport, PHONE, signUp } from "./fixtures";
import { fixture, fulfillPortfolio, source, test } from "./portfolio-fixture";

const toolbar = (page: Page) => page.locator("[data-portfolio-toolbar]");
const history = (page: Page) => page.locator("#portfolio-history");

/** Check the actual viewport: visible DOM alone does not detect a sticky bar covering a target. */
async function expectBelowToolbar(page: Page, target: Locator) {
  await expect
    .poll(async () => {
      const [bar, content] = await Promise.all([toolbar(page).boundingBox(), target.boundingBox()]);
      const viewport = page.viewportSize()!;
      return {
        toolbarInViewport: Boolean(bar && bar.y >= -1 && bar.y + bar.height <= viewport.height + 1),
        targetBelowToolbar: Boolean(bar && content && content.y >= bar.y + bar.height - 1),
        targetInViewport: Boolean(
          content && content.y >= 0 && content.y + content.height <= viewport.height + 1,
        ),
      };
    })
    .toEqual({
      toolbarInViewport: true,
      targetBelowToolbar: true,
      targetInViewport: true,
    });
}

async function scrollToHistory(page: Page) {
  // Native scrolling reaches the document on phones and the dashboard viewport on desktop.
  await history(page).evaluate((section) =>
    section.scrollIntoView({ block: "start", behavior: "instant" }),
  );
  await expectBelowToolbar(page, history(page).getByRole("heading", { name: "Trade history" }));
  await expect(
    page.getByRole("navigation", { name: "Portfolio sections" }).getByRole("link", {
      name: "History",
      exact: true,
    }),
  ).toHaveAttribute("aria-current", "location");
}

test("the shared period remains usable from history while current positions and exposure stay unchanged", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "pflow");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/dashboard/portfolio");
  const trades = history(page).getByRole("table", { name: "Closed trades" });
  await expect(trades.getByRole("row")).toHaveCount(27);
  const positions = page.getByRole("table", { name: "Open positions" });
  const exposure = page
    .getByRole("region", { name: "Open exposure", exact: true })
    .locator('dl[aria-label="All pairs exposure summary"]');
  const positionsBefore = await positions.innerText();
  const exposureBefore = await exposure.innerText();
  const navigation = page.getByRole("navigation", { name: "Portfolio sections" });
  for (const label of ["Overview", "Positions", "Analysis", "History"]) {
    await expect(navigation.getByRole("link", { name: label, exact: true })).toHaveAttribute(
      "href",
      `#portfolio-${label.toLowerCase()}`,
    );
  }

  await scrollToHistory(page);
  const heading = history(page).getByRole("heading", { name: "Trade history" });
  const sevenDays = toolbar(page).getByRole("button", { name: "7 days", exact: true });
  await expect(sevenDays).toBeInViewport();
  await sevenDays.click();
  await expect(trades.getByRole("row")).toHaveCount(10);
  await expect(history(page)).toContainText("7 days");
  await expectBelowToolbar(page, heading);
  await expect(trades).toBeInViewport();
  await expect(positions).toHaveText(positionsBefore, { useInnerText: true });
  await expect(exposure).toHaveText(exposureBefore, { useInnerText: true });

  const historyLink = navigation.getByRole("link", { name: "History", exact: true });
  const search = history(page).getByRole("searchbox", { name: "Search trades" });
  await historyLink.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  const historyView = history(page)
    .getByRole("group", { name: "History view", exact: true })
    .getByRole("button", { name: "History", exact: true });
  await expect(historyView).toBeFocused();
  await expectBelowToolbar(page, historyView);
  await page.keyboard.press("Tab");
  await expect(search).toBeFocused();
  await expectBelowToolbar(page, search);
  await page.keyboard.press("Tab");
  const bothSides = history(page)
    .getByRole("group", { name: "Trade side" })
    .getByRole("button", { name: "Both sides", exact: true });
  await expect(bothSides).toBeFocused();
  await expectBelowToolbar(page, bothSides);
  await page.keyboard.press("Shift+Tab");
  await expect(search).toBeFocused();
  await expectBelowToolbar(page, search);

  await search.fill("nonexistent asset");
  await expect(history(page).getByRole("heading", { name: "No matching trades" })).toBeVisible();
  // Short histories cannot reach the usual sticky-header threshold at the end of the page.
  await navigation.getByRole("link", { name: "Overview", exact: true }).click();
  await historyLink.click();
  await expect(historyLink).toHaveAttribute("aria-current", "location");
  await expectBelowToolbar(page, heading);
  await history(page).getByRole("button", { name: "Clear filters", exact: true }).first().click();
  await expect(search).toHaveValue("");
  await expect(trades.getByRole("row")).toHaveCount(10);
  expect(await fitsViewport(page)).toBe(true);
});

test("a pending or failed period request keeps its last range and history until retry succeeds", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "pfail");
  await page.emulateMedia({ reducedMotion: "reduce" });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requested = new Promise<void>((resolve) => {
    started = resolve;
  });
  let fail = true;
  await page.route(source, async (route) => {
    if (new URL(route.request().url()).searchParams.get("period") === "7d" && fail) {
      started();
      await held;
      await route.fulfill({ status: 503, json: { error: API_ERRORS.portfolio_unavailable.error } });
    } else await fulfillPortfolio(route, { json: fixture });
  });
  await page.goto("/dashboard/portfolio");
  const trades = history(page).getByRole("table", { name: "Closed trades" });
  await expect(trades.getByRole("row")).toHaveCount(27);
  await scrollToHistory(page);
  const range = toolbar(page).locator("p").first();
  const previousRange = await range.innerText();
  await toolbar(page).getByRole("button", { name: "7 days", exact: true }).click();
  try {
    await requested;
    await expect(toolbar(page).getByRole("status")).toContainText(
      "Updating portfolio… Showing 30 days.",
    );
    await expect(range).toHaveText(previousRange);
    await expect(history(page)).toContainText("30 days");
    await expect(trades.getByRole("row")).toHaveCount(27);
  } finally {
    release();
  }
  await expect(toolbar(page).getByRole("status")).toContainText(
    "Update failed. Showing the last available snapshot.",
  );
  await expect(range).toHaveText(previousRange);
  await expect(history(page)).toContainText("30 days");
  await expect(trades.getByRole("row")).toHaveCount(27);
  const retry = toolbar(page).getByRole("button", { name: "Retry loading" });
  await expect(retry).toBeInViewport();
  fail = false;
  await retry.click();
  await expect(trades.getByRole("row")).toHaveCount(10);
  await expect(range).not.toHaveText(previousRange);
  await expect(history(page)).toContainText("7 days");
  await expect(toolbar(page).getByRole("status")).toBeEmpty();
  await expectBelowToolbar(page, history(page).getByRole("heading", { name: "Trade history" }));
});

test(
  "viewing an asset's trades opens history with the search focused below the toolbar",
  PHONE,
  async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "passet");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/dashboard/portfolio");
    await expect(history(page).getByRole("table", { name: "Closed trades" })).toBeVisible();
    await toolbar(page)
      .getByRole("navigation", { name: "Portfolio sections" })
      .getByRole("link", { name: "Analysis", exact: true })
      .click();
    const viewTrades = page.getByRole("button", { name: "View BTC trades", exact: true });
    await viewTrades.evaluate((button) =>
      button.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await viewTrades.click();
    const search = history(page).getByRole("searchbox", { name: "Search trades" });
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("BTC");
    await expectBelowToolbar(page, history(page).getByRole("heading", { name: "Trade history" }));
    await expectBelowToolbar(page, search);
    const filteredTrades = history(page)
      .getByRole("table", { name: "Closed trades" })
      .getByRole("button", { name: /^View .* trade / });
    await expect
      .poll(() =>
        filteredTrades.evaluateAll(
          (buttons) =>
            buttons.length > 0 &&
            buttons.every((button) => button.ariaLabel?.startsWith("View BTC trade ")),
        ),
      )
      .toBe(true);
    await expect(search).toBeFocused();
    expect(await fitsViewport(page)).toBe(true);
  },
);
