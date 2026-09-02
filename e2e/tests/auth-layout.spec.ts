import type { Browser, Page } from "@playwright/test";

import { expect, test, waitForTurnstile } from "../fixtures";

const routes = [
  { action: "Sign in", route: "/en/sign-in" },
  { action: "Create account", route: "/en/register" },
  { action: "Send reset link", route: "/en/forgot-password" },
  { action: "Update password", route: "/en/reset-password" },
] as const;

async function expectContainedInViewport(page: Page) {
  const overflow = await page.evaluate(() => ({
    horizontal: document.documentElement.scrollWidth - window.innerWidth,
    vertical: document.documentElement.scrollHeight - window.innerHeight,
  }));

  expect(overflow.horizontal).toBeLessThanOrEqual(0);
  expect(overflow.vertical).toBeLessThanOrEqual(0);
}

async function expectGoogleAfterPrimaryAction(page: Page, action: string) {
  const primaryAction = page.getByRole("button", { name: action });
  const googleAction = page.getByRole("button", { name: "Continue with Google" });

  await expect(googleAction).toBeInViewport();
  const [primaryBox, googleBox] = await Promise.all([
    primaryAction.boundingBox(),
    googleAction.boundingBox(),
  ]);
  expect(primaryBox).not.toBeNull();
  expect(googleBox).not.toBeNull();
  expect(googleBox!.y).toBeGreaterThan(primaryBox!.y);
}

async function verifyAuthRoutes(
  browser: Browser,
  viewport: { width: number; height: number },
  visualVisible: boolean,
) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();

  try {
    for (const scenario of routes) {
      await page.goto(scenario.route);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("button", { name: scenario.action })).toBeInViewport();
      await expectContainedInViewport(page);

      if (scenario.route === "/en/sign-in" || scenario.route === "/en/register") {
        await expectGoogleAfterPrimaryAction(page, scenario.action);
      }
      if (scenario.route === "/en/register") {
        await expect(page.getByLabel("Email")).toBeVisible();
      }

      const visual = page.getByTestId("auth-visual");
      if (visualVisible) await expect(visual).toBeVisible();
      else await expect(visual).toBeHidden();
    }

    await page.goto("/en/verify-email");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Continue to Dexera" })).toBeInViewport();
    await expectContainedInViewport(page);
  } finally {
    await context.close();
  }
}

test("auth routes stay inside a 1280 by 720 desktop viewport", async ({ browser }) => {
  await verifyAuthRoutes(browser, { width: 1280, height: 720 }, true);
});

test("auth routes stay inside a 390 by 844 mobile viewport", async ({ browser }) => {
  await verifyAuthRoutes(browser, { width: 390, height: 844 }, false);
});

test("the tallest mobile registration states remain fully usable", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();

  try {
    await page.goto("/en/register");
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await waitForTurnstile(page);

    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("alert")).toHaveCount(5);
    await expect(page.getByRole("button", { name: "Create account" })).toBeInViewport();
    await expectGoogleAfterPrimaryAction(page, "Create account");
    await expectContainedInViewport(page);

    await page.getByLabel("Create password").fill("VeryLongPassword1!");
    await page.getByLabel("Create password").press("Tab");
    await expect(page.getByText("Password strength: Strong")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create account" })).toBeInViewport();
    await expectGoogleAfterPrimaryAction(page, "Create account");
    await expectContainedInViewport(page);
  } finally {
    await context.close();
  }
});
