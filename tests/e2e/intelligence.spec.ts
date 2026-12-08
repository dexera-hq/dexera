import { expect, fitsViewport, hydrated, ingestNews, PHONE, signUp, test } from "./fixtures";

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

test("Intelligence shows the stories, filters them and keeps the view", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "intel");
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Intelligence" }).first().click();
  await expect(page.getByRole("heading", { name: "Intelligence", level: 1 })).toBeVisible();
  await hydrated(page);

  // Feed: the newest story is open beside the list, with Dexera's reading; its headline links out.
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

  // Markets: every tracked market has a card, the quiet ones too; the busiest one's detail leads
  // to its stories, filtering the feed by it.
  await page.getByRole("tab", { name: "Markets" }).click();
  await expect(page.getByText("No stories", { exact: true }).first()).toBeVisible();
  // Hiding quiet markets leaves only cards with stories.
  await page.getByRole("switch", { name: "Hide quiet markets" }).click();
  await expect(page.getByText("No stories", { exact: true })).toHaveCount(0);
  await page.getByRole("switch", { name: "Hide quiet markets" }).click();
  // The Markets menu opens on a search, which narrows the list as the person types. Enter picks
  // the first match, and a search with none says so.
  await page.getByRole("button", { name: "Markets: all markets" }).click();
  const markets = page.getByRole("dialog", { name: "Markets" });
  const find = markets.getByRole("searchbox", { name: "Find a market" });
  await expect(find).toBeFocused();
  await find.fill("zzz");
  await expect(markets.getByRole("status")).toHaveText("No match for “zzz”");
  await find.fill("sol");
  const matches = markets.getByRole("button", { name: /^SOL/ });
  await expect(matches.first()).toBeVisible();
  await expect(markets.getByRole("button")).toHaveCount((await matches.count()) + 1);
  await find.press("Enter");
  await expect(find).toHaveValue("");
  await expect(markets.getByRole("button", { name: /^SOL\b/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Markets: SOL" })).toBeVisible();
  await page.getByRole("button", { name: "Show all markets" }).click();
  // The Markets menu narrows the tab to the markets picked.
  await page.getByRole("button", { name: "Markets: all markets" }).click();
  const pick = page.getByRole("dialog", { name: "Markets" }).getByRole("button").nth(1);
  const picked = ((await pick.getAttribute("aria-label")) ?? "").split(",")[0] ?? "";
  await pick.click();
  await page.keyboard.press("Escape");
  const cards = page.getByRole("button", { name: /Show details\.$/ });
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAttribute("aria-label", new RegExp(`^${picked}:`));
  await page.getByRole("button", { name: "Show all markets" }).click();
  const busiest = page.getByRole("button", { name: /\d+ stor(y|ies).*Show details\.$/ }).first();
  const symbol = ((await busiest.getAttribute("aria-label")) ?? "").split(":")[0] ?? "";
  await busiest.click();
  await page
    .getByRole("dialog", { name: symbol })
    .getByRole("button", { name: /Read the stories$/ })
    .click();
  await expect(page.getByRole("tab", { name: "Feed" })).toHaveAttribute("aria-selected", "true");
  const marketFilter = page.getByRole("button", { name: `Market: ${symbol}` });
  await expect(marketFilter).toBeVisible();
  await expect(story.locator("li").filter({ hasText: symbol }).first()).toBeVisible();

  // Headlines only, a line each, by default; topics and markets on asking.
  await expect(rows.first()).toHaveAttribute("data-rows", "scan");
  await page.getByRole("button", { name: "Show topics and markets" }).click();
  await expect(rows.first()).toHaveAttribute("data-rows", "read");

  // The tab, the filter and the rows survive a reload, read from the cookie on the server.
  await page.getByRole("tab", { name: "Topics" }).click();
  // Which topics came up depends on the hour the simulated wire is read at.
  await expect(page.getByRole("button", { name: /: \d+ stor(y|ies)/ }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole("tab", { name: "Topics" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Feed" }).click();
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
  await page.goto("/dashboard/intelligence");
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
  await page.goto("/dashboard/intelligence");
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
    await signUp(page.request, baseURL, "intelphone");
    await page.goto("/dashboard/intelligence");
    await hydrated(page);
    const topicA = page.locator("[data-article]").first();
    await expect(topicA).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
    await topicA.click();
    const story = isMobile
      ? page.getByRole("dialog", { name: "Story" })
      : page.getByRole("complementary", { name: "Story" });
    await expect(story.getByRole("heading", { name: "Markets it may move" })).toBeVisible();
    if (isMobile) await page.keyboard.press("Escape");
    for (const tab of ["Markets", "Topics"]) {
      await page.getByRole("tab", { name: tab }).click();
      expect(await fitsViewport(page)).toBe(true);
    }
  },
);
