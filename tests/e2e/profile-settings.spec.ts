import type { Page } from "@playwright/test";
import { expect, fitsViewport, signUp, test } from "./fixtures";

async function png(page: Page, color: string) {
  const data = await page.evaluate((fill) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = fill;
    context.fillRect(0, 0, 32, 32);
    return canvas.toDataURL("image/png").split(",")[1];
  }, color);
  return { name: "profile.png", mimeType: "image/png", buffer: Buffer.from(data ?? "", "base64") };
}

test("profile photo saves, replaces, survives reload and is removed from the account", async ({
  page,
}, testInfo) => {
  const account = await signUp(page.request, testInfo.project.use.baseURL, "photo");
  await page.goto("/dashboard/portfolio");
  await page
    .getByRole("button", { name: `Account menu, ${account.username}`, exact: true })
    .filter({ visible: true })
    .click();
  await page.getByRole("menuitem", { name: "Profile settings" }).click();
  await expect(page.getByRole("heading", { name: "Profile settings" })).toBeVisible();
  const photo = page.locator("main img");
  const edit = page.getByRole("button", { name: "Change profile photo", exact: true });
  const pencil = edit.locator(':scope > span[aria-hidden="true"]');
  if (testInfo.project.name.startsWith("desktop")) {
    await page.mouse.move(0, 0);
    await expect(pencil).toHaveCSS("opacity", "0");
    await edit.hover();
  }
  await expect(pencil).toHaveCSS("opacity", "1");
  await expect(photo).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save photo", exact: true })).toBeDisabled();
  let previous = "";
  for (const color of ["black", "white"]) {
    const choosing = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Change profile photo", exact: true }).click();
    await (await choosing).setFiles(await png(page, color));
    await expect(page.locator("#photo-filename")).toHaveText("profile.png");
    await expect(photo).toHaveAttribute("src", /^data:image\/png/);
    await page.getByRole("button", { name: "Save photo", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Profile photo", exact: true }).getByRole("status"),
    ).toHaveText("Profile photo saved.");
    await expect(photo).toHaveAttribute("src", /\/api\/avatars\//);
    const saved = await photo.getAttribute("src");
    expect(saved).not.toBe(previous);
    previous = saved ?? "";
    await expect(
      page.locator(`button[aria-haspopup="menu"] img[src="${previous}"]`).first(),
    ).toBeAttached();
    await page.reload();
    await expect(photo).toHaveAttribute("src", previous);
  }
  await page.getByRole("button", { name: "Remove photo", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Profile photo", exact: true }).getByRole("status"),
  ).toContainText("Profile photo removed.");
  await expect(photo).toHaveCount(0);
  await page.reload();
  await expect(photo).toHaveCount(0);
  expect(await fitsViewport(page)).toBe(true);
});

test("profile rejects invalid files and preserves drafts on save failure for retry", async ({
  page,
}, testInfo) => {
  await signUp(page.request, testInfo.project.use.baseURL, "phfail");
  await page.goto("/dashboard/settings");
  const choose = page.getByLabel("Choose a profile photo");
  for (const file of [
    { name: "unsafe.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg/>") },
    { name: "large.png", mimeType: "image/png", buffer: Buffer.alloc(10 * 1024 * 1024 + 1) },
    { name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not an image") },
  ]) {
    await choose.setInputFiles(file);
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save photo", exact: true })).toBeDisabled();
  }
  await choose.setInputFiles(await png(page, "black"));
  await page.route("**/api/account/avatar", (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: "unavailable", message: "Photo storage is unavailable. Try again." } },
    }),
  );
  await page.getByRole("button", { name: "Save photo", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page.locator("main img")).toHaveAttribute("src", /^data:image\/png/);
  await page.unroute("**/api/account/avatar");
  await page.getByRole("button", { name: "Save photo", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Profile photo", exact: true }).getByRole("status"),
  ).toHaveText("Profile photo saved.");
  const saved = await page.locator("main img").getAttribute("src");
  await page.route("**/api/account/avatar", (route) =>
    route.fulfill({ status: 503, body: "Unavailable" }),
  );
  await page.getByRole("button", { name: "Remove photo", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page.locator("main img")).toHaveAttribute("src", saved ?? "");
  await page.unroute("**/api/account/avatar");
  await choose.setInputFiles(await png(page, "white"));
  await page.getByRole("button", { name: "Cancel selection" }).click();
  await expect(page.locator("main img")).toHaveAttribute("src", saved ?? "");
  await page.getByRole("button", { name: "Remove photo", exact: true }).click();
  await expect(page.locator("main img")).toHaveCount(0);
});

test("profile settings requires sign in", async ({ page }) => {
  await page.goto("/dashboard/settings");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fsettings/);
});

test("profile controls fit both themes and remain keyboard accessible", async ({
  page,
}, testInfo) => {
  await signUp(page.request, testInfo.project.use.baseURL, "phview");
  await page.goto("/dashboard/settings");
  const choose = page.getByLabel("Choose a profile photo");
  await choose.setInputFiles(await png(page, "black"));
  await expect(page.getByRole("button", { name: "Save photo", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Change profile photo", exact: true }).focus();
  await expect(
    page
      .getByRole("button", { name: "Change profile photo", exact: true })
      .locator(':scope > span[aria-hidden="true"]'),
  ).toHaveCSS("opacity", "1");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Save photo", exact: true })).toBeFocused();
  for (const theme of ["dark", "light"]) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await fitsViewport(page)).toBe(true);
      await expect(
        page.getByRole("button", { name: "Change profile photo", exact: true }),
      ).toBeVisible();
      await testInfo.attach(`profile-${theme}-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
  }
});
