import { apiOrigin, expect, test, testPassword, waitForTurnstile, webOrigin } from "../fixtures";

test("redirects anonymous visitors away from protected routes", async ({ page }) => {
  await page.goto("/en/app");
  await expect(page).toHaveURL(`${webOrigin}/en/sign-in`);
  await expect(page.getByRole("heading", { name: "Sign in to Dexera" })).toBeVisible();
});

test("registers an invited user and establishes cookie-backed access", async ({
  page,
  records,
}) => {
  const invitation = await records.waitlist.createInvitation();
  const response = await page.goto(`/en/register?invite=${encodeURIComponent(invitation.token)}`);
  expect(response?.headers()["content-security-policy"]).toContain(
    `connect-src 'self' ${apiOrigin} https://challenges.cloudflare.com`,
  );
  await expect(page.getByLabel("Work email")).toHaveValue(invitation.email);
  await page.getByLabel("Full name").fill("Browser Member");
  await page.getByLabel("Create password").fill(testPassword);
  await page.getByLabel("Confirm password").fill(testPassword);
  await page.getByLabel(/I agree to the Terms/u).check();
  await waitForTurnstile(page);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(`${webOrigin}/en/app`);
  const sessionCookie = (await page.context().cookies()).find(
    (cookie) => cookie.name === "dexera.session_token",
  );
  expect(sessionCookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  const access = await page.request.get(`${apiOrigin}/access/me`);
  expect(access.ok()).toBe(true);
  await expect(access.json()).resolves.toMatchObject({
    session: { user: { email: invitation.email, accessStatus: "active" } },
  });
});

test("redirects a revoked session to access denied", async ({ browser, records }) => {
  const user = await records.users.create();
  const storageState = await records.users.signIn(user);
  const context = await browser.newContext({ storageState });
  const page = await context.newPage();
  try {
    await page.goto("/en/app");
    await expect(page.locator('header[aria-label="Workspace toolbar"]')).toBeVisible();
    await records.users.updateAccess(user.id, "revoked");
    await page.reload();
    await expect(page).toHaveURL(`${webOrigin}/en/access-denied`);
    await expect(page.getByRole("heading", { name: "Your access is not active." })).toBeVisible();
  } finally {
    await context.close();
  }
});
