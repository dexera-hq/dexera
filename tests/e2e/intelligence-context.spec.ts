import {
  expect,
  fitsViewport,
  hydrated,
  ingestContext,
  ingestNews,
  PHONE,
  signUp,
  test,
} from "./fixtures";

test.beforeAll(async () => {
  await ingestNews();
  await ingestContext();
});

test("Positioning lists the futures and opens one market's weeks", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "intelpos");
  await page.goto("/dashboard/intelligence");
  await hydrated(page);
  await page.getByRole("tab", { name: "Positioning" }).click();
  // The day picker is for the news tabs only.
  await expect(page.getByRole("group", { name: "Day" })).toHaveCount(0);

  const bitcoin = page.getByRole("button", { name: /^Bitcoin: / });
  await expect(bitcoin).toHaveAttribute("aria-pressed", "true");
  const detail = page.getByRole("region", { name: "Bitcoin positioning" });
  await expect(detail.getByRole("heading", { name: "Bitcoin", level: 2 })).toBeVisible();
  await expect(detail.getByText("Leveraged funds as the speculators.")).toBeVisible();
  await expect(detail.getByRole("figure", { name: /net contracts by group/ })).toBeVisible();
  // The latest mock report is this week's, so nothing is out of date.
  await expect(detail.getByText("Out of date")).toHaveCount(0);

  // Gold reads managed money, and the choice survives a reload.
  await page.getByRole("button", { name: /^Gold: / }).click();
  const gold = page.getByRole("region", { name: "Gold positioning" });
  await expect(gold.getByText("Managed money as the speculators.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("tab", { name: "Positioning" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("button", { name: /^Gold: / })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("Seasonality shows a market's year, and says when one is not worked out yet", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "intelseason");
  await page.goto("/dashboard/intelligence");
  await hydrated(page);
  await page.getByRole("tab", { name: "Seasonality" }).click();
  await expect(page.getByRole("heading", { name: "BTC", level: 2 })).toBeVisible();
  await expect(page.getByRole("list", { name: "BTC average return by month" })).toBeVisible();
  await expect(page.getByRole("listitem", { name: /^Jan: / })).toBeVisible();
  await expect(page.getByRole("img", { name: /typical year from \d+ years/ })).toBeVisible();
  // A bar reads out on focus as on hover.
  await page.getByRole("listitem", { name: /^Jan: / }).focus();
  await expect(page.getByRole("region", { name: "By month" }).locator("figcaption")).toContainText(
    "Jan",
  );

  // The statistics runs reach one market a run: a later one has none yet.
  await page.getByRole("combobox", { name: "Market" }).click();
  await page.getByRole("option", { name: "AAVE", exact: true }).click();
  await expect(page.getByText("Not worked out yet")).toBeVisible();
});

test("Calendar lists what is scheduled and the Markets cards carry the outlook", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "intelcal");
  await page.goto("/dashboard/intelligence");
  await hydrated(page);
  await page.getByRole("tab", { name: "Calendar" }).click();
  await page.getByRole("button", { name: "90 days" }).click();
  await expect(page.getByText("Fed rate decision").first()).toBeVisible();
  await expect(page.getByText("Weekly futures positioning").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Next major event" })).toBeVisible();
  await page.getByRole("button", { name: "7 days" }).click();
  await expect(page.getByRole("button", { name: "7 days" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Today's Markets cards add the outlook under the news: positioning, the season, volatility.
  await page.getByRole("tab", { name: "Markets" }).click();
  const outlook = page.locator("[data-outlook]").first();
  await expect(outlook).toBeVisible();
  await expect(outlook).toContainText("Positioning");
  await expect(outlook).toContainText("Volatility");
});

test("A positioning outage says so and recovers on retry", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "intelposout");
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
  await page.goto("/dashboard/intelligence");
  await hydrated(page);
  await page.getByRole("tab", { name: "Positioning" }).click();
  await expect(
    page.getByText("This part of Intelligence is unavailable right now. Try again later."),
  ).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: /^Bitcoin: / })).toBeVisible();
});

test("The context tabs fit a phone", PHONE, async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "intelctxphone");
  await page.goto("/dashboard/intelligence");
  await hydrated(page);
  for (const [tab, ready] of [
    ["Positioning", page.getByRole("region", { name: "Bitcoin positioning" })],
    ["Seasonality", page.getByRole("region", { name: "By month" })],
    ["Calendar", page.getByRole("region", { name: /day|Today|Tomorrow/ }).first()],
  ] as const) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(ready).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
  }
});
