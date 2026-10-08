import { expect, hydrated, test } from "./fixtures";

test("the status page reaches the Rust API through the web proxy", async ({ page }) => {
  await page.goto("/status");
  await hydrated(page);
  const checkApi = page.getByRole("button", { name: "Check API", exact: true });
  await checkApi.focus();
  await expect(checkApi).toBeFocused();
  await checkApi.press("Enter");
  await expect(page.getByRole("status")).toHaveText("API connected");
});

for (const scenario of [
  { name: "an unavailable API", status: 503, body: { status: "unavailable" } },
  { name: "an invalid API response", status: 200, body: { status: "ok" } },
]) {
  test(`the status page reports ${scenario.name}`, async ({ page }) => {
    await page.route("**/api/health", (route) =>
      route.fulfill({
        status: scenario.status,
        contentType: "application/json",
        body: JSON.stringify(scenario.body),
      }),
    );
    await page.goto("/status");
    await hydrated(page);
    await page.getByRole("button", { name: "Check API", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("API unavailable");
  });
}
