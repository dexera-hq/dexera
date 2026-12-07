import { resolve } from "node:path";
import { portsFor } from "../../scripts/runtime.mjs";
import { expect, fitsViewport, hydrated, PHONE, signUp, test } from "./fixtures";

/** Runs the news cron until the simulated wire's latest stories are all stored: a run keeps ten. */
async function ingest() {
  const { api } = portsFor(resolve(import.meta.dirname, "../.."));
  for (let run = 0; run < 3; run += 1) {
    const response = await fetch(
      `http://127.0.0.1:${api}/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*`,
    );
    expect(response.ok).toBe(true);
  }
}

test.beforeAll(ingest);

test("Intelligence shows the stories, filters them and keeps the view", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "intel");
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Intelligence" }).first().click();
  await expect(page.getByRole("heading", { name: "Intelligence", level: 1 })).toBeVisible();
  await hydrated(page);

  // Feed: the newest story is open beside the list, with Dexera's reading and its provenance.
  const rows = page.locator("[data-article]");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeGreaterThan(5);
  const story = page.getByRole("complementary", { name: "Story" });
  await expect(story.getByRole("heading", { name: "Dexera's reading" })).toBeVisible();
  await expect(
    story.getByRole("link", { name: "Read the story on news.example.com" }),
  ).toHaveAttribute("href", /^https:\/\/news\.example\.com\/story\//);
  await expect(story.getByText("keywords-1")).toBeVisible();
  await expect(story.getByText(/not a trading signal/)).toBeVisible();

  // j moves to the next story.
  await rows.first().focus();
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toHaveAttribute("aria-current", "true");
  await expect(rows.nth(1)).toBeFocused();
  const second = (await rows.nth(1).locator("span").first().innerText()).split("\n")[0] ?? "";
  await expect(story.getByRole("heading", { level: 2 })).toHaveText(second);

  // Markets: choosing the busiest market filters the feed by it.
  await page.getByRole("tab", { name: "Markets" }).click();
  const busiest = page.getByRole("button", { name: /stories.*Show these stories/ }).first();
  const symbol = ((await busiest.getAttribute("aria-label")) ?? "").split(":")[0] ?? "";
  await busiest.click();
  await expect(page.getByRole("tab", { name: "Feed" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("combobox", { name: "Market" })).toContainText(symbol);
  await expect(story.locator("li").filter({ hasText: symbol }).first()).toBeVisible();

  // The tab and the filter survive a reload, read from the cookie on the server.
  await page.getByRole("tab", { name: "Sources" }).click();
  await expect(page.getByRole("heading", { name: "Simulated wire" })).toBeVisible();
  await expect(page.getByText("Its text is never stored or rewritten.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("tab", { name: "Sources" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Feed" }).click();
  await expect(page.getByRole("combobox", { name: "Market" })).toContainText(symbol);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("combobox", { name: "Market" })).toContainText("Every market");

  // Topics shows every category.
  await page.getByRole("tab", { name: "Topics" }).click();
  await expect(page.getByRole("button", { name: /^Central banks: \d+ stories/ })).toBeVisible();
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

test(
  "A story opens beside the list, or in a sheet on a phone, and the page fits",
  PHONE,
  async ({ page, baseURL, isMobile }) => {
    await signUp(page.request, baseURL, "intelphone");
    await page.goto("/dashboard/intelligence");
    await hydrated(page);
    const first = page.locator("[data-article]").first();
    await expect(first).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
    await first.click();
    const story = isMobile
      ? page.getByRole("dialog", { name: "Story" })
      : page.getByRole("complementary", { name: "Story" });
    await expect(story.getByRole("heading", { name: "Markets it may move" })).toBeVisible();
    if (isMobile) await page.keyboard.press("Escape");
    for (const tab of ["Markets", "Topics", "Sources"]) {
      await page.getByRole("tab", { name: tab }).click();
      expect(await fitsViewport(page)).toBe(true);
    }
  },
);
