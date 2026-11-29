import type { Page } from "@playwright/test";
import {
  expect,
  fitsViewport,
  hydrated,
  latestCode,
  PASSWORD,
  PHONE,
  signUp,
  test,
} from "./fixtures";

const SESSION_COOKIE = "__Host-dexera_session";
const NEW_PASSWORD = "a better password";

/** Opens a settings section as a new account, signed up in the page's own context. */
async function open(page: Page, baseURL: string | undefined, label: string, section = "") {
  const account = await signUp(page.request, baseURL, label);
  await page.goto(`/dashboard/settings${section}`);
  await hydrated(page);
  // The section hydrates after the shell, once its own data has streamed in.
  await page.waitForFunction(() => {
    const controls = [...document.querySelectorAll("main button, main input")];
    return (
      controls.length > 0 &&
      controls.every((node) => Object.keys(node).some((key) => key.startsWith("__react")))
    );
  });
  return account;
}

/** An error on the page. Errors animate out, so an earlier one may still be leaving. */
const alertSaying = (page: Page, text: string) =>
  page.locator("main").getByRole("alert").filter({ hasText: text });

const tokenOf = async (page: Page) =>
  (await page.context().cookies()).find((cookie) => cookie.name === SESSION_COOKIE)?.value;

/** A picture much larger than the API takes, drawn by the browser. */
async function photo(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    const context = canvas.getContext("2d");
    const pixels = context?.createImageData(1200, 800);
    if (!context || !pixels) throw new Error("no canvas");
    for (let i = 0; i < pixels.data.length; i += 1) {
      pixels.data[i] = i % 4 === 3 ? 255 : (i * 7919) % 251;
    }
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1] ?? "";
  });
  return { name: "photo.png", mimeType: "image/png", buffer: Buffer.from(base64, "base64") };
}

test("a person renames themselves", PHONE, async ({ page, baseURL }, testInfo) => {
  const account = await open(page, baseURL, "rename");
  const name = page.getByRole("button", { name: /^Username: / });
  const field = page.getByRole("textbox", { name: "Username" });
  await name.focus();
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(account.username);
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(name).toBeFocused();

  // Leaving the field neither renames nor loses what was typed.
  let writes = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/account/username")) writes += 1;
  });
  await name.click();
  await field.fill("half_typed");
  await page.getByRole("heading", { name: "Settings" }).click();
  await expect(field).toHaveValue("half_typed");
  await page.getByRole("button", { name: "Cancel editing" }).click();
  await expect(name).toHaveText(account.username);
  expect(writes).toBe(0);

  await name.click();
  await field.fill("x");
  await field.press("Enter");
  await expect(
    page.locator("main").getByText("Use 3 to 20 letters, numbers or underscores."),
  ).toBeVisible();
  await expect(field).toBeFocused();
  await field.fill("support");
  await field.press("Enter");
  await expect(page.locator("main").getByText(/That username is taken/)).toBeVisible();
  await expect(name).toHaveText(account.username);
  expect(await fitsViewport(page)).toBe(true);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(field).toHaveValue("support");
  const renamed = `n_${account.username}`.slice(0, 20);
  await field.fill(renamed);
  await page.getByRole("button", { name: "Save username" }).click();
  await expect(page.getByText("Username saved", { exact: true })).toBeAttached();
  await expect(name).toBeFocused();
  // The account menu, rendered by the layout, shows the new name.
  await page.reload();
  await expect(name).toHaveText(renamed);
  await testInfo.attach("profile", { body: await page.screenshot(), contentType: "image/png" });
});

test("an outage keeps what was typed and can be retried", async ({ page, baseURL }) => {
  await open(page, baseURL, "outage");
  await page.route("**/api/account/username", (route) => route.fulfill({ status: 503, body: "" }));
  await page.getByRole("button", { name: /^Username: / }).click();
  const field = page.getByRole("textbox", { name: "Username" });
  await field.fill("kept_name");
  await field.press("Enter");
  await expect(page.locator("main").getByText(/We couldn't reach Dexera\./)).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(field).toHaveValue("kept_name");
});

test("a session that ended goes to sign in and back", async ({ page, baseURL }) => {
  // Alerts finish loading first: a load that finds the session gone also goes to sign in.
  const streaming = page.waitForResponse((response) =>
    response.url().includes("/api/alerts/stream"),
  );
  await open(page, baseURL, "ended");
  await streaming;
  await page.getByRole("button", { name: /^Username: / }).click();
  await page.getByRole("textbox", { name: "Username" }).fill("too_late");
  await page.context().clearCookies();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fsettings$/);
  await expect(page.getByRole("heading", { name: "Sign in to Dexera" })).toBeVisible();
});

test("a picture is prepared, replaced and removed", PHONE, async ({ page, baseURL }) => {
  await open(page, baseURL, "photo");
  const input = page.getByLabel("Picture file");
  // The streamed page is briefly present twice, hidden, until React moves it into place.
  await expect(input).toHaveCount(1);
  await input.setInputFiles({
    name: "page.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from("<svg/>"),
  });
  await expect(page.getByText("Choose a PNG, JPEG or WebP image.")).toBeVisible();
  await input.setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("not an image"),
  });
  await expect(page.getByText("That image couldn't be opened.")).toBeVisible();

  const sent = page.waitForRequest((request) => request.url().endsWith("/api/account/avatar"));
  await input.setInputFiles(await photo(page));
  const { image } = (await sent).postDataJSON() as { image: string };
  expect(Buffer.from(image, "base64").length).toBeLessThanOrEqual(64 * 1024);
  await expect(page.getByText("Picture saved.")).toBeVisible();
  await expect(page.locator("main").locator('img[src*="/api/avatars/"]')).toBeVisible();
  expect(await fitsViewport(page)).toBe(true);

  const edit = page.getByRole("button", { name: "Edit picture" });
  const picture = page.locator("main").locator('img[src*="/api/avatars/"]');
  const remove = async () => {
    await edit.click();
    await page.getByRole("menuitem", { name: "Remove picture" }).click();
  };
  await edit.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Choose another" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
  await page.route("**/api/account/avatar", (route) => route.fulfill({ status: 503, body: "" }));
  await remove();
  await expect(page.getByText("We couldn't reach Dexera.")).toBeVisible();
  await expect(picture).toBeVisible();
  await page.unroute("**/api/account/avatar");
  await remove();
  await expect(page.getByText("Picture removed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload picture" })).toBeFocused();
  await expect(picture).toHaveCount(0);

  // Undo puts the same picture back.
  const again = page.waitForRequest((request) => request.method() === "PUT");
  await page.getByRole("button", { name: "Undo" }).click();
  expect(((await again).postDataJSON() as { image: string }).image).toBe(image);
  await expect(page.getByText("Picture restored.")).toBeVisible();
  await expect(edit).toBeFocused();
  await expect(picture).toBeVisible();
});

test("a picture can be dropped on the avatar", async ({ page, baseURL }) => {
  await open(page, baseURL, "drop");
  const { buffer } = await photo(page);
  const transfer = await page.evaluateHandle((base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "photo.png", { type: "image/png" }));
    return data;
  }, buffer.toString("base64"));
  const avatar = page.getByRole("button", { name: "Upload picture" });
  await avatar.dispatchEvent("dragover", { dataTransfer: transfer });
  await avatar.dispatchEvent("drop", { dataTransfer: transfer });
  await expect(page.getByText("Picture saved.")).toBeVisible();
});

test(
  "the current password changes it and ends other sessions",
  PHONE,
  async ({ page, baseURL, browser }) => {
    const account = await open(page, baseURL, "passw", "/security");
    const other = await browser.newContext(baseURL ? { baseURL } : {});
    const headers = { Origin: new URL(baseURL ?? "http://127.0.0.1").origin };
    const signIn = (password: string) =>
      other.request.post("/api/auth/password", {
        data: { login: account.username, password },
        headers,
      });
    expect((await signIn(PASSWORD)).status()).toBe(200);
    const otherPage = await other.newPage();
    await otherPage.goto("/dashboard/settings/security");
    await expect(otherPage.getByRole("heading", { name: "Security" })).toBeVisible();

    const before = await tokenOf(page);
    await page.getByRole("button", { name: "Change password" }).click();
    const current = page.getByLabel("Current password");
    const next = page.getByLabel("New password", { exact: true });
    await expect(current).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(alertSaying(page, "Enter your current password.")).toBeVisible();
    await current.fill("not my password");
    await next.fill("short");
    await page.keyboard.press("Enter");
    await expect(next).toBeFocused();
    await next.fill(NEW_PASSWORD);
    await page.keyboard.press("Enter");
    await expect(alertSaying(page, "That isn't your current password.")).toBeVisible();
    await expect(current).toBeFocused();
    expect(await fitsViewport(page)).toBe(true);
    await current.fill(PASSWORD);
    await page.keyboard.press("Enter");
    await expect(
      page.getByText("Password saved. Your other sessions are signed out."),
    ).toBeVisible();
    const after = await tokenOf(page);
    expect(after).toBeTruthy();
    expect(after).not.toBe(before);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Security" })).toBeVisible();

    await otherPage.goto("/dashboard/settings");
    await expect(otherPage).toHaveURL(/\/login/);
    expect((await signIn(PASSWORD)).status()).toBe(401);
    expect((await signIn(NEW_PASSWORD)).status()).toBe(200);
    await other.close();
  },
);

test("an emailed code replaces a forgotten password", async ({ page, baseURL }) => {
  // Waits out the resend cooldown of the sign-up code.
  test.setTimeout(90_000);
  const account = await open(page, baseURL, "forgot", "/security");
  await page.getByRole("button", { name: "Change password" }).click();
  await page.getByRole("button", { name: "Use an email code" }).click();
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(alertSaying(page, "Too many codes requested.")).toBeVisible();
  await page.waitForTimeout(31_000);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const code = page.getByLabel("Code", { exact: true });
  await expect(code).toBeFocused();
  const real = await latestCode(account.email, 1);
  await code.fill(real === "000000" ? "000001" : "000000");
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.keyboard.press("Enter");
  // A wrong code refuses the change without signing the person out.
  await expect(alertSaying(page, "That code didn't match")).toBeVisible();
  await code.fill(real);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Password saved.")).toBeVisible();
});

test("preferences and the control center share one state", PHONE, async ({ page, baseURL }) => {
  await open(page, baseURL, "prefs", "/preferences");
  const mentions = page.locator("main").getByRole("switch", { name: "Chat mentions" });
  const streaming = page.locator("main").getByRole("switch", { name: "Streaming mode" });
  await mentions.click();
  await streaming.click();
  await expect(page.locator("html")).toHaveAttribute("data-streaming", "");
  await page
    .getByRole("button", { name: /account|prefs_/i })
    .filter({ visible: true })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /Control center/ }).click();
  const panel = page.getByRole("dialog", { name: "Control center" });
  await expect(panel.getByRole("button", { name: /^Notifications/ })).toContainText("2 of 3 kinds");
  await panel.getByRole("button", { name: /^Streaming/ }).click();
  await expect(streaming).not.toBeChecked();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(mentions).not.toBeChecked();
  await expect(streaming).not.toBeChecked();
  expect(await fitsViewport(page)).toBe(true);
});

test("account changes are refused from other sites and without a session", async ({
  request,
  baseURL,
}) => {
  const body = { username: "someone" };
  const proof = { method: "current_password", password: PASSWORD };
  const change = { proof, new_password: NEW_PASSWORD };
  const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
  for (const [headers, status] of [
    [{ Origin: "https://evil.example" }, 403],
    [{ Origin: origin }, 401],
  ] as const) {
    const responses = [
      await request.put("/api/account/username", { data: body, headers }),
      await request.put("/api/account/password", { data: change, headers }),
      await request.post("/api/account/password/code", { headers }),
    ];
    expect(responses.map((response) => response.status())).toEqual([status, status, status]);
  }
});

for (const section of ["", "/security", "/preferences"]) {
  test(`settings${section} requires sign in`, async ({ page }) => {
    await page.goto(`/dashboard/settings${section}`);
    await expect(page).toHaveURL(
      new RegExp(`/login\\?next=${encodeURIComponent(`/dashboard/settings${section}`)}$`),
    );
  });
}
