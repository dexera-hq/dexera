import {
  expect,
  fitsViewport,
  hydrated,
  ingestNews,
  intelligenceSection,
  openIntelligence,
  PHONE,
  signUp,
  test,
} from "./fixtures";

test.beforeAll(ingestNews);

/**
 * A zone where it is mid-afternoon now. The simulated wire holds the last eight hours or so, so
 * "today" holds them all whatever the hour the tests run at. Etc zones count their sign backwards.
 */
function afternoonZone() {
  const offset = ((15 - new Date().getUTCHours() + 36) % 24) - 12;
  return offset === 0 ? "Etc/UTC" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}

test.use({ timezoneId: afternoonZone() });

test("Intelligence opens on the overview, and News shows, filters and keeps its view", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "intel");
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Intelligence" }).first().click();
  await expect(page.getByRole("heading", { name: "Intelligence", level: 1 })).toBeVisible();
  await hydrated(page);

  // The overview holds a card a module, each heading linking to its full view.
  await expect(intelligenceSection(page, "Overview")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("[data-module]")).toHaveCount(6);
  await page.locator("[data-module=news]").getByRole("link", { name: "News" }).click();
  await expect(intelligenceSection(page, "News")).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/\?view=news$/);

  // News: the newest story is open beside the list, with Dexera's reading; its headline links out.
  const rows = page.locator("[data-article]");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeGreaterThan(5);
  const story = page.getByRole("complementary", { name: "Story" });
  await expect(story.getByRole("heading", { name: "Dexera's reading" })).toBeVisible();
  await expect(story.getByRole("heading", { level: 2 }).getByRole("link")).toHaveAttribute(
    "href",
    /^https:\/\/news\.example\.com\/story\//,
  );

  // j moves to the next story.
  await rows.first().focus();
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toHaveAttribute("aria-current", "true");
  await expect(rows.nth(1)).toBeFocused();
  const second = (await rows.nth(1).locator("span").first().innerText()).split("\n")[0] ?? "";
  await expect(story.getByRole("heading", { level: 2 })).toHaveText(second);

  // Outlook: every tracked market has a card, the quiet ones too.
  await intelligenceSection(page, "Outlook").click();
  await expect(page.getByText("No stories", { exact: true }).first()).toBeVisible();
  // Hiding quiet markets leaves only cards with stories.
  await page.getByRole("switch", { name: "Hide quiet markets" }).click();
  await expect(page.getByText("No stories", { exact: true })).toHaveCount(0);
  await page.getByRole("switch", { name: "Hide quiet markets" }).click();
  // The market menu opens on a search, which narrows the list as the person types. Enter picks
  // the first match and closes the menu, and a search with none says so.
  await page.getByRole("button", { name: "Market: all markets" }).click();
  const markets = page.getByRole("dialog", { name: "Market" });
  const find = markets.getByRole("searchbox", { name: "Find a market" });
  await expect(find).toBeFocused();
  await find.fill("zzz");
  await expect(markets.getByRole("status")).toHaveText("No match for “zzz”");
  await find.fill("sol");
  const matches = markets.getByRole("button", { name: /^SOL/ });
  await expect(matches.first()).toBeVisible();
  await expect(markets.getByRole("button")).toHaveCount((await matches.count()) + 1);
  await find.press("Enter");
  await expect(markets).toBeHidden();
  await expect(page.getByRole("button", { name: "Market: SOL" })).toBeVisible();
  await expect(page).toHaveURL(/view=outlook&market=SOL-PERP$/);
  await page.getByRole("button", { name: "Show all markets" }).click();
  await expect(page).toHaveURL(/\?view=outlook$/);
  // The busiest market's detail leads to its stories, following that market.
  const busiest = page.getByRole("button", { name: /\d+ stor(y|ies).*Show details\.$/ }).first();
  const symbol = ((await busiest.getAttribute("aria-label")) ?? "").split(":")[0] ?? "";
  await busiest.click();
  await page
    .getByRole("dialog", { name: symbol })
    .getByRole("button", { name: /Read the stories$/ })
    .click();
  await expect(intelligenceSection(page, "News")).toHaveAttribute("aria-current", "page");
  const marketFilter = page.getByRole("button", { name: `Market: ${symbol}` });
  await expect(marketFilter).toBeVisible();
  await expect(story.locator("li").filter({ hasText: symbol }).first()).toBeVisible();

  // Headlines only, a line each, by default; topics and markets on asking.
  await expect(rows.first()).toHaveAttribute("data-rows", "scan");
  await page.getByRole("button", { name: "Show topics and markets" }).click();
  await expect(rows.first()).toHaveAttribute("data-rows", "read");

  // The news view and the rows survive a reload, read from the cookie on the server, and the
  // section and the market from the address.
  const newsView = page.getByRole("group", { name: "News view" });
  await newsView.getByRole("button", { name: "Topics" }).click();
  // Which topics came up depends on the hour the simulated wire is read at.
  await expect(page.getByRole("button", { name: /: \d+ stor(y|ies)/ }).first()).toBeVisible();
  await page.reload();
  await expect(newsView.getByRole("button", { name: "Topics" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await newsView.getByRole("button", { name: "Stories" }).click();
  await expect(marketFilter).toBeVisible();
  await expect(rows.first()).toHaveAttribute("data-rows", "read");
  await page.getByRole("button", { name: "Show all markets" }).click();
  await expect(page.getByRole("button", { name: "Market: all markets" })).toBeVisible();

  // The topic menu lists the day's topics with their counts. Several may be picked; the menu stays
  // open for the next, and the feed shows stories in any of them.
  await page.getByRole("button", { name: "Topic: all topics" }).click();
  const menu = page.getByRole("dialog", { name: "Topic" });
  const topicA = menu.getByRole("button").nth(1);
  const topicB = menu.getByRole("button").nth(2);
  const firstName = ((await topicA.getAttribute("aria-label")) ?? "").split(",")[0] ?? "";
  const secondName = ((await topicB.getAttribute("aria-label")) ?? "").split(",")[0] ?? "";
  await topicA.click();
  await topicB.click();
  await expect(topicA).toHaveAttribute("aria-pressed", "true");
  await expect(topicB).toHaveAttribute("aria-pressed", "true");
  await expect(menu.getByRole("button", { name: "All topics" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: `Topic: ${firstName}, ${secondName}` }),
  ).toBeVisible();
  await expect(rows.first()).toContainText(new RegExp(`${firstName}|${secondName}`));
  await page.getByRole("button", { name: "Show all topics" }).click();

  // An earlier day shows its own stories, or says it has none. Back to today returns.
  const day = page.getByRole("group", { name: "Day" });
  await expect(day.getByRole("button", { name: "Next day" })).toBeDisabled();
  await day.getByRole("button", { name: "Previous day" }).click();
  await expect(day.getByRole("button", { name: /^(?!Today).*Choose a day$/ })).toContainText(
    "Yesterday",
  );
  const heading = page.getByRole("heading", { level: 2 }).first();
  await expect(heading).not.toHaveText(/^Today/);
  await expect(rows.first().or(page.getByText("No stories on this day"))).toBeVisible();
  await page.getByRole("button", { name: "Back to today" }).click();
  await expect(heading).toHaveText(/^Today/);
  // The calendar's jumps reach a week back.
  await day.getByRole("button", { name: /Choose a day$/ }).click();
  await page
    .getByRole("dialog", { name: "Choose a day" })
    .getByRole("button", { name: "A week ago" })
    .click();
  await expect(heading).not.toHaveText(/^Today/);
  await page.getByRole("button", { name: "Back to today" }).click();
  await expect(heading).toHaveText(/^Today/);
});

test("A news outage says so and recovers on retry", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "intelout");
  let fail = true;
  await page.route("**/api/intelligence/articles?**", (route) =>
    fail
      ? route.fulfill({
          status: 503,
          json: {
            error: {
              code: "unavailable",
              message: "News is unavailable right now. Try again later.",
            },
          },
        })
      : route.continue(),
  );
  await page.goto("/dashboard/intelligence?view=news");
  await expect(page.getByText("News is unavailable right now. Try again later.")).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("[data-article]").first()).toBeVisible();
});

test("Today's refresh keeps the older stories loaded", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "intelrefresh");
  // Small pages, so a few stories already need "Show older stories".
  await page.route("**/api/intelligence/articles?**", (route) =>
    route.continue({ url: `${route.request().url()}&limit=4` }),
  );
  await page.clock.install();
  await page.goto("/dashboard/intelligence?view=news");
  await hydrated(page);
  const rows = page.locator("[data-article]");
  await expect(rows).toHaveCount(4);
  await page.getByRole("button", { name: "Show older stories" }).click();
  await expect(rows).toHaveCount(8);

  // Five minutes on, today's stories are read again quietly: nothing new, so the list stays whole.
  const refreshed = page.waitForResponse("**/api/intelligence/articles?**");
  await page.clock.runFor(5 * 60_000);
  await refreshed;
  await expect(rows).toHaveCount(8);
  await expect(page.getByRole("button", { name: "Show older stories" })).toBeVisible();
});

test(
  "A story opens beside the list, or in a sheet on a phone, and the page fits",
  PHONE,
  async ({ page, baseURL, isMobile }) => {
    await openIntelligence(page, baseURL, "intelphone", "News");
    const topicA = page.locator("[data-article]").first();
    await expect(topicA).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
    await topicA.click();
    const story = isMobile
      ? page.getByRole("dialog", { name: "Story" })
      : page.getByRole("complementary", { name: "Story" });
    await expect(story.getByRole("heading", { name: "Markets it may move" })).toBeVisible();
    if (isMobile) await page.keyboard.press("Escape");
    await page
      .getByRole("group", { name: "News view" })
      .getByRole("button", { name: "Topics" })
      .click();
    expect(await fitsViewport(page)).toBe(true);
    await intelligenceSection(page, "Outlook").click();
    expect(await fitsViewport(page)).toBe(true);
  },
);
