import { expectNoBlockingAccessibilityViolations } from "../accessibility";
import { expect, test } from "../fixtures";

for (const scenario of [
  { route: "/en", state: "English landing" },
  { route: "/fr", state: "French landing" },
  { route: "/en/sign-in", state: "English sign-in" },
  { route: "/fr/register", state: "French registration" },
] as const) {
  test(`${scenario.state} has no blocking automated accessibility violations`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(scenario.route);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoBlockingAccessibilityViolations(page, scenario.route);
  });
}

test("authenticated member workspace has no blocking automated accessibility violations", async ({
  browser,
  records,
}) => {
  const member = await records.users.create({ role: "member" });
  const context = await browser.newContext({
    reducedMotion: "reduce",
    storageState: await records.users.signIn(member),
  });
  const page = await context.newPage();
  try {
    await page.goto("/en/app");
    await expect(page.locator('header[aria-label="Workspace toolbar"]')).toBeVisible();
    await expectNoBlockingAccessibilityViolations(page, "/en/app");
  } finally {
    await context.close();
  }
});

test("administrator workspace has no blocking automated accessibility violations", async ({
  browser,
  records,
}) => {
  const admin = await records.users.create({ role: "admin" });
  const context = await browser.newContext({
    reducedMotion: "reduce",
    storageState: await records.users.signIn(admin),
  });
  const page = await context.newPage();
  try {
    await page.goto("/en/app/admin");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoBlockingAccessibilityViolations(page, "/en/app/admin");
  } finally {
    await context.close();
  }
});
