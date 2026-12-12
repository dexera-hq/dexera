import {
  expect,
  fitsViewport,
  ingestContext,
  ingestNews,
  intelligenceSection,
  openIntelligence,
  PHONE,
  test,
} from "./fixtures";

test.beforeAll(async () => {
  await ingestNews();
  await ingestContext();
});

test("Positioning lists the futures, opens one market's weeks and reads the day shown", async ({
  page,
  baseURL,
}) => {
  await openIntelligence(page, baseURL, "intelpos", "Positioning");

  const bitcoin = page.getByRole("button", { name: /^Bitcoin: / });
  await expect(bitcoin).toHaveAttribute("aria-pressed", "true");
  const detail = page.getByRole("region", { name: "Bitcoin positioning" });
  await expect(detail.getByRole("heading", { name: "Bitcoin", level: 2 })).toBeVisible();
  await expect(detail.getByRole("figure", { name: /net contracts by group/ })).toBeVisible();
  // The latest mock report is this week's, so nothing is out of date.
  await expect(detail.getByText("Out of date")).toHaveCount(0);

  // Switching market keeps the page where it is: nothing above or below it jumps.
  const viewport = page.locator("[class*=contentViewport]");
  // The chart sizes itself after its first frame, so the page settles before it is measured.
  let settled = -1;
  await expect
    .poll(async () => {
      const height = await viewport.evaluate((node) => node.scrollHeight);
      const same = height === settled;
      settled = height;
      return same;
    })
    .toBe(true);
  await viewport.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  const before = await viewport.evaluate((node) => [node.scrollTop, node.scrollHeight]);
  await page.getByRole("button", { name: /^Gold: / }).click();
  const gold = page.getByRole("region", { name: "Gold positioning" });
  await expect(gold.getByRole("figure", { name: /Gold net contracts by group/ })).toBeVisible();
  expect(await viewport.evaluate((node) => [node.scrollTop, node.scrollHeight])).toEqual(before);

  // The day picker serves every tab: a week back reads the reports out by then.
  const asOf = page.waitForRequest(/\/api\/intelligence\/positioning\?as_of_ms=\d+/);
  const day = page.getByRole("group", { name: "Day" });
  for (let step = 0; step < 7; step += 1)
    await day.getByRole("button", { name: "Previous day" }).click();
  await asOf;
  await expect(gold).toBeVisible();

  // The market survives a reload; the day starts over on today.
  await page.reload();
  await expect(intelligenceSection(page, "Positioning")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: /^Gold: / })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("Seasonality shows a market's year from the market followed, and says when one is not worked out yet", async ({
  page,
  baseURL,
}) => {
  await openIntelligence(page, baseURL, "intelseason", "Seasonality");
  // Following every market, Seasonality shows the first one tracked.
  await expect(page.getByRole("button", { name: "Market: all markets" })).toBeVisible();
  await expect(page.getByRole("list", { name: "BTC average return by month" })).toBeVisible();
  await expect(page.getByRole("listitem", { name: /^Jan: / })).toBeVisible();
  await expect(page.getByRole("img", { name: /typical year from \d+ years/ })).toBeVisible();
  await expect(page.getByText("Next 4 weeks")).toBeVisible();
  // No card about Bitcoin's correlation with itself.
  await expect(page.getByText("With Bitcoin")).toHaveCount(0);
  // A bar reads out on focus as on hover.
  await page.getByRole("listitem", { name: /^Jan: / }).focus();
  await expect(page.getByRole("region", { name: "By month" }).locator("figcaption")).toContainText(
    "Jan",
  );

  // Another day reads that day's season: its year so far instead of the weeks ahead.
  await page
    .getByRole("group", { name: "Day" })
    .getByRole("button", { name: "Previous day" })
    .click();
  await expect(page.getByText(/^Year to /)).toBeVisible();
  await expect(page.getByText("Next 4 weeks")).toHaveCount(0);

  // The statistics runs reach one market a run: a later one has none yet.
  await page.getByRole("button", { name: "Market: all markets" }).click();
  await page.getByRole("searchbox", { name: "Find a market" }).fill("AAVE");
  await page.getByRole("button", { name: "AAVE", exact: true }).click();
  await expect(page.getByText("Not worked out yet")).toBeVisible();
});

test("Calendar shows economic table, filters, event history chart, month view and day picker", async ({
  page,
  baseURL,
}) => {
  await openIntelligence(page, baseURL, "intelcal", "Calendar");

  const upcoming = page.getByRole("list", { name: "Coming up" });
  await expect(upcoming.getByRole("button").first()).toBeVisible();

  // Default Table view shows Investing.com-style economic events with Actual/Forecast/Previous.
  const table = page.getByRole("region", { name: "Economic calendar" });
  await expect(table.getByRole("button", { name: /GDP MoM/ })).toBeVisible();
  await expect(table.getByRole("button", { name: /Retail Sales m\/m/ })).toBeVisible();

  // Clicking an economic event opens the detail dialog with its beginner guide, surprise context
  // and historical Actual vs Forecast chart.
  await table.getByRole("button", { name: /GDP MoM/ }).click();
  const dialog = page.getByRole("dialog", { name: "GDP MoM" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("region", { name: "What this event means" })).toBeVisible();
  await expect(dialog.getByText(/Stronger than forecast/).first()).toBeVisible();
  await expect(
    dialog.getByRole("img", { name: /GDP MoM actual versus forecast across \d+ releases/ }),
  ).toBeVisible();
  await expect(dialog.getByText("Revised from 0.2%")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // The week strip lists the whole week, or one day of it, from the same loaded week.
  const dateRange = page.getByRole("group", { name: "Date range" });
  const week = dateRange.getByRole("button", { name: /^This week, / });
  await expect(week).toHaveAttribute("aria-pressed", "true");
  const days = dateRange.getByRole("button", { name: /^\w+day, \w+ \d+, [1-9]\d* events?/ });
  await days.first().click();
  await expect(days.first()).toHaveAttribute("aria-pressed", "true");
  await expect(week).toHaveAttribute("aria-pressed", "false");
  await expect(table.locator("h2")).toHaveCount(1);
  await week.click();
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await dateRange.getByRole("button", { name: "Next week" }).click();
  await expect(dateRange.getByRole("button", { name: /^Next week, / })).toBeVisible();
  await dateRange.getByRole("button", { name: "Previous week" }).click();
  await expect(page.locator("[data-pending]")).toHaveCount(0);

  // Impact and economies are pressed in place; the last impact level stays on.
  const impact = page.getByRole("group", { name: "Impact" });
  await expect(impact.getByRole("button", { name: "High impact" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await impact.getByRole("button", { name: "Low impact" }).click();
  await expect(impact.getByRole("button", { name: "Low impact" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Economies live in one picker; picking every one stores no country filter.
  const economiesButton = page.getByRole("button", { name: /^Economies: / });
  await expect(economiesButton).toHaveAccessibleName("Economies: 11 economies and crypto");
  await economiesButton.click();
  const economies = page.getByRole("dialog", { name: "Economies" });
  await economies.getByRole("checkbox", { name: "United States" }).click();
  await expect(economies.getByRole("checkbox", { name: "United States" })).not.toBeChecked();
  await expect(economies.getByRole("checkbox", { name: "Major economies" })).toHaveAttribute(
    "data-state",
    "indeterminate",
  );
  await page.keyboard.press("Escape");
  await expect(table.getByRole("button", { name: /Nonfarm Payrolls/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(economiesButton).toHaveAccessibleName("Economies: 11 economies and crypto");
  await expect(page.getByRole("button", { name: "Reset filters" })).toHaveCount(0);
  await economiesButton.click();
  await economies.getByRole("checkbox", { name: "Select all economies" }).click();
  await expect(economiesButton).toHaveAccessibleName(/^Economies: All \d+ economies/);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Reset filters" }).click();

  // Search narrows the table instantly; clearing restores it.
  const search = page.getByRole("searchbox", { name: "Filter events" });
  await search.fill("Nonfarm Payrolls");
  await expect(table.getByRole("button", { name: /Nonfarm Payrolls/ })).toBeVisible();
  await expect(table.getByRole("button", { name: /GDP MoM/ })).toHaveCount(0);
  await search.fill("");

  // Switching to Month view shows the 6-week board, arrow navigation and DaySheet.
  await page
    .getByRole("radiogroup", { name: "Calendar view" })
    .getByRole("radio", { name: "Month" })
    .click();
  const board = page.getByRole("region", { name: /^\w+ \d{4}$/ });
  await expect(board).toBeVisible();

  // Month view preference survives a reload.
  await page.reload();
  await expect(intelligenceSection(page, "Calendar")).toHaveAttribute("aria-current", "page");
  await expect(board).toBeVisible();

  // The arrow keys move the day; the next month's arrow moves the board.
  const picked = board.getByRole("button", { pressed: true });
  const was = (await picked.getAttribute("aria-label")) ?? "";
  await picked.press("ArrowRight");
  await expect(board.getByRole("button", { pressed: true })).not.toHaveAttribute("aria-label", was);
  await expect(board.getByRole("button", { pressed: true })).toBeFocused();
  const title = await board.getByRole("heading", { level: 2 }).textContent();
  await board.getByRole("button", { name: "Next month" }).click();
  await expect(board.getByRole("heading", { level: 2 })).not.toHaveText(title ?? "");

  // The news cannot look ahead: a later day reads today there.
  await intelligenceSection(page, "News").click();
  await expect(
    page.getByRole("group", { name: "Day" }).getByRole("button", { name: /^Today, / }),
  ).toBeVisible();

  // A question in the Ask Era panel opens the terminal on the relevant market and sends it with
  // the event's context.
  await intelligenceSection(page, "Calendar").click();
  await page
    .getByRole("radiogroup", { name: "Calendar view" })
    .getByRole("radio", { name: "Table" })
    .click();
  // The month moved the picked day on; the strip's Today brings the table back to this week.
  await dateRange.getByRole("button", { name: "Today" }).click();
  await dateRange.getByRole("button", { name: /^This week, / }).click();
  await table.getByRole("button", { name: /GDP MoM/ }).click();
  const askEra = page
    .getByRole("dialog", { name: "GDP MoM" })
    .getByRole("region", { name: "Ask Era" });
  const question = askEra.getByRole("button").first();
  const asked = (await question.textContent()) ?? "";
  expect(asked).toMatch(/\?$/);
  await question.click();
  await expect(page).toHaveURL(/\/dashboard\/terminal\?instrument=/);
  const log = page.getByRole("log", { name: "Conversation" });
  await expect(log).toContainText(asked);
  await expect(log).toContainText("GDP MoM");
  await expect(log.getByText("Era replied")).toBeAttached({ timeout: 15_000 });
});

test("An outlook card stays brief, shows its lean's factors and opens its market's detail", async ({
  page,
  baseURL,
}) => {
  await openIntelligence(page, baseURL, "intelcard", "Outlook");
  const open = page.getByRole("button", { name: /^BTC: .*Show details\.$/ });
  const card = page.getByTestId("market-card").filter({ has: open });
  await expect(card).not.toContainText("Positioning");

  // The lean is a fact about the signals, its factors one hover or tap away.
  const lean = card.getByRole("button", {
    name: /^BTC (leans up|leans down|mixed|no lean), score [+-]?\d+\. Show why\.$/,
  });
  await expect(lean).toHaveText(/^(Leans up|Leans down|Mixed|No lean)$/);
  // The footer says the lean once, as the chip.
  await expect(card).not.toContainText("Outlook");
  await lean.hover();
  const why = page.getByRole("tooltip").getByTestId("lean-card");
  await expect(why.getByLabel(/^Score [+-]?\d+$/)).toBeVisible();
  await expect(why.getByRole("img", { name: /^Conviction / })).toBeVisible();
  await expect(why).not.toContainText(/buy|sell|a score of/i);
  // Opening the chip does not open the card.
  await lean.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await open.click();
  const dialog = page.getByRole("dialog", { name: "BTC" });
  const verdict = dialog.getByRole("region", { name: "Lean" });
  await expect(verdict).toBeVisible();
  // The same conviction bars as the chip's card, with no "Outlook" label or word beside them.
  await expect(verdict.getByRole("img", { name: /^Conviction / })).toBeVisible();
  await expect(verdict).not.toContainText("Outlook");
  const signals = dialog.getByRole("list", { name: "Signals" });
  await expect(signals).toContainText("Positioning");
  await expect(signals).toContainText("Volatility");
  await expect(signals).toContainText("Funding");
  await expect(dialog.getByText(/^Why it/)).toHaveCount(0);
  // The next event opens its day in the calendar.
  const ticket = dialog.getByRole("button", { name: /^Next: .*Show it in the calendar\.$/ });
  if (await ticket.count()) {
    await ticket.click();
    await expect(intelligenceSection(page, "Calendar")).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("radiogroup", { name: "Calendar view" })).toBeVisible();
    await intelligenceSection(page, "Outlook").click();
    await page.getByRole("button", { name: /^BTC: .*Show details\.$/ }).click();
  }
  // On to the market's seasons, then its funding.
  // Leading on follows the market everywhere, and the address says so.
  await dialog.getByRole("button", { name: /Open seasonality$/ }).click();
  await expect(intelligenceSection(page, "Seasonality")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Market: BTC" })).toBeVisible();
  await expect(page).toHaveURL(/view=seasonality&market=BTC-PERP$/);
  // Following one market, the outlook is that market's detail on the page.
  await intelligenceSection(page, "Outlook").click();
  await expect(page.getByRole("region", { name: "Lean" })).toBeVisible();
  await page.getByRole("button", { name: "Show all markets" }).click();
  await page.getByRole("button", { name: /^ETH: .*Show details\.$/ }).click();
  await page
    .getByRole("dialog", { name: "ETH" })
    .getByRole("button", { name: /Open funding$/ })
    .click();
  await expect(intelligenceSection(page, "Funding")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "ETH funding" })).toBeVisible();
});

test("Funding lists who pays most, charts one market's rates and says when one is not read yet", async ({
  page,
  baseURL,
}) => {
  await openIntelligence(page, baseURL, "intelfund", "Funding");
  const detail = page.getByRole("region", { name: "BTC funding" });
  await expect(detail.getByRole("heading", { name: "BTC", level: 2 })).toBeVisible();
  await expect(detail.getByText("Latest", { exact: true })).toBeVisible();
  await expect(detail.getByText("Against price", { exact: true })).toBeVisible();
  await expect(detail.getByRole("img", { name: /percentile of \d+ days$/ })).toBeVisible();
  const chart = detail.getByRole("figure", { name: "BTC funding, annualized" });
  await expect(chart).toBeVisible();
  // The span is a window over the whole history: a mark snaps it, the keys nudge its start and
  // dragging across the strip sets it.
  const span = detail.getByRole("group", { name: "Span" });
  const days = detail.getByRole("slider", { name: "Days shown" });
  await expect(days).toHaveAttribute("aria-valuenow", "30");
  await span.getByRole("button", { name: "Last 7 days" }).click();
  await expect(span.getByRole("button", { name: "Last 7 days" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(days).toHaveAttribute("aria-valuetext", "Last 7 days");
  await expect(detail.getByText("Last 7 days", { exact: true })).toBeVisible();
  await days.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(days).toHaveAttribute("aria-valuenow", "8");
  await expect(span.getByRole("button", { name: "Last 7 days" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.keyboard.press("PageUp");
  await expect(days).toHaveAttribute("aria-valuenow", "30");
  const strip = (await days.locator("xpath=../..").boundingBox())!;
  const middle = strip.y + strip.height / 2;
  await page.mouse.move(strip.x + strip.width * 0.6, middle);
  await page.mouse.down();
  await page.mouse.move(strip.x + 2, middle, { steps: 4 });
  await page.mouse.up();
  await expect(days).toHaveAttribute("aria-valuenow", await days.getAttribute("aria-valuemax"));
  await expect(chart).toBeVisible();
  // The mock's rates are this hour's, so nothing is out of date.
  await expect(detail.getByText("Out of date")).toHaveCount(0);

  // Funding runs reach one market a run, in tracked order: the list holds those read.
  const rows = page.getByRole("button", { name: /^(BTC|ETH): [+-]?\d/ });
  await expect(rows.first()).toBeVisible();
  const eth = page.getByRole("button", { name: /^ETH: / });
  await eth.click();
  await expect(eth).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "ETH funding" })).toBeVisible();

  // The market survives a reload.
  await page.reload();
  await expect(page.getByRole("region", { name: "ETH funding" })).toBeVisible();

  // A market the runs have not reached yet says so.
  await page.getByRole("button", { name: "Market: ETH" }).click();
  await page.getByRole("searchbox", { name: "Find a market" }).fill("AAVE");
  await page.getByRole("button", { name: "AAVE", exact: true }).click();
  await expect(page.getByText("Not read yet")).toBeVisible();
});

test("A funding outage says so and recovers on retry", async ({ page, baseURL }) => {
  let fail = true;
  await page.route("**/api/intelligence/funding", (route) =>
    fail
      ? route.fulfill({
          status: 503,
          json: {
            error: {
              code: "unavailable",
              message: "This part of Intelligence is unavailable right now. Try again later.",
            },
          },
        })
      : route.continue(),
  );
  await openIntelligence(page, baseURL, "intelfundout", "Funding");
  await expect(
    page.getByText("This part of Intelligence is unavailable right now. Try again later."),
  ).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("region", { name: "BTC funding" })).toBeVisible();
});

test("Calendar shows the ECB's and the BoJ's decisions, and says when some dates are missing", async ({
  page,
  baseURL,
}) => {
  // The page says when a bank's page could not be read.
  await page.route("**/api/intelligence/calendar?*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), partial: true } });
  });
  await openIntelligence(page, baseURL, "intelbanks", "Calendar");
  await expect(page.getByText("Some dates missing")).toBeVisible();
  await page
    .getByRole("radiogroup", { name: "Calendar view" })
    .getByRole("radio", { name: "Month" })
    .click();
  const board = page.getByRole("region", { name: /^\w+ \d{4}$/ });
  await expect(board).toBeVisible();
  // The mock banks meet every six weeks and eight times a year: a few months show both.
  const seen = { ecb: false, boj: false };
  for (let month = 0; month < 4 && !(seen.ecb && seen.boj); month += 1) {
    if (month) {
      const title = await board.getByRole("heading", { level: 2 }).textContent();
      const loaded = page.waitForResponse(
        (res) => res.url().includes("/api/intelligence/calendar?") && res.status() === 200,
      );
      await board.getByRole("button", { name: "Next month" }).click();
      await loaded;
      await expect(board.getByRole("heading", { level: 2 })).not.toHaveText(title ?? "");
      await expect(page.locator("[data-pending]")).toHaveCount(0);
    }
    seen.ecb ||= (await board.getByRole("button", { name: /ECB rate decision/ }).count()) > 0;
    seen.boj ||= (await board.getByRole("button", { name: /BoJ rate decision/ }).count()) > 0;
  }
  expect(seen).toEqual({ ecb: true, boj: true });
  // A BoJ decision has no set time: its day says about when.
  const boj = board.getByRole("button", { name: /BoJ rate decision/ }).first();
  await boj.click();
  const sheet = page.getByRole("region", { name: /^\w+day, \w+ \d+$/ });
  await expect(sheet.getByText("BoJ rate decision")).toBeVisible();
  await expect(sheet.getByText(/^About /)).toBeVisible();
});

test("A positioning outage says so and recovers on retry", async ({ page, baseURL }) => {
  let fail = true;
  await page.route("**/api/intelligence/positioning", (route) =>
    fail
      ? route.fulfill({
          status: 503,
          json: {
            error: {
              code: "unavailable",
              message: "This part of Intelligence is unavailable right now. Try again later.",
            },
          },
        })
      : route.continue(),
  );
  await openIntelligence(page, baseURL, "intelposout", "Positioning");
  await expect(
    page.getByText("This part of Intelligence is unavailable right now. Try again later."),
  ).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: /^Bitcoin: / })).toBeVisible();
});

test("The context sections fit a phone", PHONE, async ({ page, baseURL }) => {
  await openIntelligence(page, baseURL, "intelctxphone");
  for (const [tab, ready] of [
    ["Positioning", page.getByRole("region", { name: "Bitcoin positioning" })],
    ["Funding", page.getByRole("region", { name: "BTC funding" })],
    ["Seasonality", page.getByRole("region", { name: "By month" })],
    ["Calendar", page.getByRole("radiogroup", { name: "Calendar view" })],
  ] as const) {
    await intelligenceSection(page, tab).click();
    await expect(ready).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
  }
  // Month view also fits a phone without horizontal overflow.
  await page
    .getByRole("radiogroup", { name: "Calendar view" })
    .getByRole("radio", { name: "Month" })
    .click();
  await expect(page.getByRole("region", { name: /^\w+ \d{4}$/ })).toBeVisible();
  expect(await fitsViewport(page)).toBe(true);
});
