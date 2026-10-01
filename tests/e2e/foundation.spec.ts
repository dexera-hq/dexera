import { test as base, expect } from "@playwright/test";

const test = base.extend<{ browserDiagnostics: undefined }>({
  browserDiagnostics: [
    async ({ page }, use, testInfo) => {
      const consoleEntries: string[] = [];
      const errors: string[] = [];
      const failedRequests: string[] = [];
      page.on("console", (entry) => consoleEntries.push(`[${entry.type()}] ${entry.text()}`));
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("requestfailed", (request) =>
        failedRequests.push(
          `${request.method()} ${request.url()}: ${request.failure()?.errorText}`,
        ),
      );
      await use(undefined);
      await testInfo.attach("browser-diagnostics", {
        body: JSON.stringify(
          { console: consoleEntries, pageErrors: errors, failedRequests },
          null,
          2,
        ),
        contentType: "application/json",
      });
      expect(errors, "No uncaught browser errors").toEqual([]);
      expect(failedRequests, "No failed network requests").toEqual([]);
    },
    { auto: true },
  ],
});

test("foundation reaches the Rust API through the web proxy", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Dexera", exact: true })).toBeVisible();
  await expect(page.getByText("Foundation ready", { exact: true })).toBeVisible();
  const checkApi = page.getByRole("button", { name: "Check API", exact: true });
  await checkApi.focus();
  await expect(checkApi).toBeFocused();
  await checkApi.press("Enter");
  await expect(page.getByRole("status")).toHaveText("API connected");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    "Page fits the viewport",
  ).toBe(true);
  await testInfo.attach("foundation-connected", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});

for (const scenario of [
  { name: "an unavailable API", status: 503, body: { status: "unavailable" } },
  { name: "an invalid API response", status: 200, body: { status: "ok" } },
]) {
  test(`foundation reports ${scenario.name}`, async ({ page }) => {
    await page.route("**/api/health", (route) =>
      route.fulfill({
        status: scenario.status,
        contentType: "application/json",
        body: JSON.stringify(scenario.body),
      }),
    );
    await page.goto("/");
    await page.getByRole("button", { name: "Check API", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("API unavailable");
  });
}
