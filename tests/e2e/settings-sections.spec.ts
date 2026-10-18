import { expect, fitsViewport, signUp, test } from "./fixtures";

test("settings tabs preserve drafts and expose wallet availability", async ({ page }, testInfo) => {
  await signUp(page.request, testInfo.project.use.baseURL, "tabs");
  await page.goto("/dashboard/settings");
  const name = page.getByRole("textbox", { name: "Username", exact: true });
  await name.fill("draft_username");
  const profile = page.getByRole("tab", { name: "Profile", exact: true });
  await profile.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Wallets", exact: true })).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Wallets", exact: true })).toBeVisible();
  await expect(
    page.getByText("Wallet connections are not available yet", { exact: true }),
  ).toBeVisible();
  await expect(name).toBeHidden();
  await page.getByRole("tab", { name: "Security", exact: true }).click();
  const current = page.getByLabel("Current password", { exact: true });
  await current.fill("unsaved password");
  await page.getByRole("tab", { name: "Profile", exact: true }).click();
  await expect(name).toHaveValue("draft_username");
  await page.getByRole("tab", { name: "Security", exact: true }).click();
  await expect(current).toHaveValue("unsaved password");
  await page.getByRole("button", { name: "Change password", exact: true }).click();
  await expect(page.getByText("Choose a password.", { exact: true }).first()).toBeVisible();
  for (const width of [390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const label of ["Profile", "Wallets", "Security", "Notifications"]) {
      await page.getByRole("tab", { name: label, exact: true }).click();
      await expect(page.getByRole("tabpanel", { name: label, exact: true })).toBeVisible();
      expect(await fitsViewport(page)).toBe(true);
    }
  }
});

test("notification preferences persist and match the control center", async ({
  page,
}, testInfo) => {
  const account = await signUp(page.request, testInfo.project.use.baseURL, "prefs");
  await page.goto("/dashboard/settings");
  await page.getByRole("tab", { name: "Notifications", exact: true }).click();
  for (const label of [
    "Pop-up notifications",
    "Market alerts",
    "Chat mentions",
    "Notification sounds",
  ]) {
    const toggle = page.getByRole("switch", { name: label, exact: true });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
  }
  await expect(page.getByRole("status").filter({ visible: true })).toContainText(
    "saved in this browser",
  );
  await page.reload();
  await page.getByRole("tab", { name: "Notifications", exact: true }).click();
  for (const label of [
    "Pop-up notifications",
    "Market alerts",
    "Chat mentions",
    "Notification sounds",
  ]) {
    await expect(page.getByRole("switch", { name: label, exact: true })).not.toBeChecked();
  }
  await page
    .getByRole("button", { name: `Account menu, ${account.username}`, exact: true })
    .filter({ visible: true })
    .click();
  await expect(page.getByRole("menuitem", { name: /Control center/ })).toContainText("Paused");
  await page.keyboard.press("Escape");
  await page.getByRole("switch", { name: "Pop-up notifications", exact: true }).click();
  await page
    .getByRole("button", { name: `Account menu, ${account.username}`, exact: true })
    .filter({ visible: true })
    .click();
  await expect(page.getByRole("menuitem", { name: /Control center/ })).not.toContainText("Paused");
});
