import { expect, fitsViewport, signUp, test } from "./fixtures";

const visibility = "/api/account/profile-visibility";

test("profile sharing is private by default, saved per account and withdrawable", async ({
  page,
  browser,
}, testInfo) => {
  const account = await signUp(page.request, testInfo.project.use.baseURL, "public");
  const visitor = await browser.newContext();
  const publicPage = await visitor.newPage();
  const path = `${testInfo.project.use.baseURL}/profiles/${account.username}`;
  await page.goto("/dashboard/settings");
  const privacy = page.getByRole("complementary", { name: "Privacy" });
  const toggle = privacy.getByRole("switch", { name: "Public profile", exact: true });
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  expect((await publicPage.goto(path))?.status()).toBe(404);
  await expect(
    publicPage.getByRole("link", { name: "Back to settings", exact: true }),
  ).toBeVisible();
  await toggle.click();
  await expect(privacy.getByRole("status")).toHaveText("Your profile is now public.");
  await expect(privacy.getByRole("link", { name: "View public profile" })).toBeVisible();
  const response = await publicPage.goto(path);
  expect(response?.status()).toBe(200);
  expect(response?.headers()["cache-control"]).toMatch(/no-store|no-cache/);
  await expect(
    publicPage.getByRole("heading", { name: account.username, exact: true }),
  ).toBeVisible();
  expect(await publicPage.content()).not.toContain(account.email);
  await privacy.getByRole("link", { name: "View public profile" }).click();
  await expect(page.getByRole("heading", { name: account.username, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(toggle).toBeChecked();
  await page.reload();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(privacy.getByRole("status")).toHaveText("Your profile is now private.");
  expect((await publicPage.goto(path))?.status()).toBe(404);
  await expect(
    publicPage.getByRole("link", { name: "Back to settings", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(toggle).not.toBeChecked();
  for (const theme of ["dark", "light"]) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await fitsViewport(page)).toBe(true);
      await expect(privacy).toBeVisible();
    }
  }
  await visitor.close();
});

test("privacy load/save failures retain the confirmed state and permit retry", async ({
  page,
}, testInfo) => {
  await signUp(page.request, testInfo.project.use.baseURL, "privfail");
  let failLoad = true;
  let failSave = true;
  await page.route(`**${visibility}`, (route) => {
    if (
      (route.request().method() === "GET" && failLoad) ||
      (route.request().method() === "PUT" && failSave)
    ) {
      return route.fulfill({
        status: 503,
        json: { error: { code: "unavailable", message: "Storage unavailable. Try again." } },
      });
    }
    return route.continue();
  });
  await page.goto("/dashboard/settings");
  const privacy = page.getByRole("complementary", { name: "Privacy" });
  const toggle = privacy.getByRole("switch", { name: "Public profile", exact: true });
  await expect(privacy.getByRole("alert")).toBeVisible();
  await expect(toggle).toBeDisabled();
  failLoad = false;
  await privacy.getByRole("button", { name: "Retry loading" }).click();
  await expect(toggle).toBeEnabled();
  await toggle.click();
  await expect(privacy.getByRole("alert")).toContainText("Your change was not saved");
  await expect(toggle).not.toBeChecked();
  failSave = false;
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(privacy.getByRole("status")).toHaveText("Your profile is now public.");
});
