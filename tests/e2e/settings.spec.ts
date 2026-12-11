import type { Page } from "@playwright/test";
import {
  codeCount,
  expect,
  fitsViewport,
  hydrated,
  latestCode,
  PHONE,
  passwordlessAccount,
  signUp,
  test,
} from "./fixtures";

/** Opens settings as a new account, signed up in the page's own context. */
async function open(page: Page, baseURL: string | undefined, label: string) {
  const account = await signUp(page.request, baseURL, label);
  await page.goto(`/dashboard/settings`);
  await hydrated(page);
  // The section hydrates after the shell, once its own data has streamed in.
  await page.waitForFunction(() => {
    const controls = [...document.querySelectorAll("main button, main input")];
    return (
      controls.length > 0 &&
      controls.every((node) => Object.keys(node).some((key) => key.startsWith("__react")))
    );
  });
  // Sections that load in the page move what is below them as they arrive (on a phone the wallets
  // take 236px less than their skeleton), so a press aimed before then lands elsewhere.
  await expect(
    page
      .locator("main")
      .getByRole("status")
      .filter({ hasText: /^Loading/ }),
  ).toHaveCount(0);
  return account;
}

/** What a toast says, in the dashboard's stack. */
const toast = (page: Page, text: string) =>
  page
    .getByRole("region", { name: /Notifications/ })
    .getByText(text)
    .first();

/** The pen's check, as assistive technology hears it. */
const saved = (page: Page) => page.locator("main").getByText("Picture saved", { exact: true });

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
    page
      .locator("main")
      .getByText("Usernames are 3 to 20 letters, numbers or underscores.")
      .filter({ visible: true }),
  ).toHaveCount(1);
  await expect(field).toBeFocused();
  await field.fill("support");
  await field.press("Enter");
  const refusal = page.locator("main").getByText(/That username is taken/);
  await expect(refusal).toBeVisible();
  await expect(refusal).not.toContainText("is back");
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
  const checked = page.waitForResponse((response) =>
    response.url().includes("/api/alerts/changes"),
  );
  await open(page, baseURL, "ended");
  await checked;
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
  await expect(toast(page, "Choose a PNG, JPEG or WebP image.")).toBeVisible();
  await input.setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("not an image"),
  });
  await expect(toast(page, "That image couldn't be opened.")).toBeVisible();

  const sent = page.waitForRequest((request) => request.url().endsWith("/api/account/avatar"));
  await input.setInputFiles(await photo(page));
  const { image } = (await sent).postDataJSON() as { image: string };
  expect(Buffer.from(image, "base64").length).toBeLessThanOrEqual(64 * 1024);
  await expect(saved(page)).toBeAttached();
  await expect(page.locator("main").getByRole("button").locator("img")).toBeVisible();
  expect(await fitsViewport(page)).toBe(true);

  const edit = page.getByRole("button", { name: "Edit picture" });
  const picture = page.locator("main").getByRole("button").locator("img");
  const remove = async () => {
    await edit.click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
  };
  await edit.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Choose another" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
  await page.route("**/api/account/avatar", (route) => route.fulfill({ status: 503, body: "" }));
  await remove();
  await expect(toast(page, "We couldn't reach Dexera.")).toBeVisible();
  await expect(picture).toBeVisible();
  await page.unroute("**/api/account/avatar");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(toast(page, "Picture removed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload picture" })).toBeVisible();
  await expect(picture).toHaveCount(0);

  // A save says so on the pen alone; only an offer to undo or retry is a toast.
  await expect(saved(page)).toHaveCount(0);
  // Undo puts the same picture back.
  const again = page.waitForRequest((request) => request.method() === "PUT");
  await page.getByRole("button", { name: "Undo" }).click();
  expect(((await again).postDataJSON() as { image: string }).image).toBe(image);
  await expect(saved(page)).toBeAttached();
  await expect(toast(page, "Picture removed")).toHaveCount(0);
  await expect(picture).toBeVisible();
  await page.reload();
  await expect(picture).toBeVisible();
});

test("a picture shows at once and rolls back when it cannot be saved", async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL, "early");
  const picture = page.locator("main").getByRole("button").locator("img");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/account/avatar", async (route) => {
    await held;
    await route.fulfill({ status: 503, body: "" });
  });
  const input = page.getByLabel("Picture file");
  await expect(input).toHaveCount(1);
  await input.setInputFiles(await photo(page));
  await expect(picture).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit picture" })).toHaveAttribute(
    "aria-busy",
    "true",
  );
  release();
  await expect(toast(page, "We couldn't reach Dexera.")).toBeVisible();
  await expect(picture).toHaveCount(0);
});

test("the keyboard opens the file picker when there is no picture", async ({ page, baseURL }) => {
  await open(page, baseURL, "keys");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload picture" }).focus();
  await page.keyboard.press("Enter");
  await chooser;
  const clicked = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload picture" }).click();
  await clicked;
  await expect(page.getByRole("menu")).toHaveCount(0);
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
  await expect(saved(page)).toBeAttached();
});

test("preferences and the control center share one state", PHONE, async ({ page, baseURL }) => {
  await open(page, baseURL, "prefs");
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
  const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
  for (const [headers, status] of [
    [{ Origin: "https://evil.example" }, 403],
    [{ Origin: origin }, 401],
  ] as const) {
    const response = await request.put("/api/account/username", { data: body, headers });
    expect(response.status()).toBe(status);
  }
});

test("settings require sign in", async ({ page }) => {
  await page.goto("/dashboard/settings");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fsettings$/);
});

test(
  "a person changes their password, which signs out their other devices",
  PHONE,
  async ({ page, request, baseURL }, testInfo) => {
    // The code step waits out the resend cooldown of the sign-up code.
    test.setTimeout(90_000);
    const account = await open(page, baseURL, "secret");
    const origin = { Origin: new URL(baseURL ?? "http://127.0.0.1").origin };
    // Another device, signed in with the password.
    const other = await request.post("/api/auth/password", {
      data: { login: account.username, password: account.password },
      headers: origin,
    });
    expect(other.status()).toBe(200);
    expect((await request.get("/api/chat/blocks")).status()).toBe(200);

    const row = page.getByRole("group", { name: "Password" });
    await expect(row).toContainText("Sign in with it or with an email code");
    await page.getByRole("button", { name: "Change password" }).click();
    const current = page.getByLabel("Current password", { exact: true });
    const next = page.getByLabel("New password", { exact: true });
    await expect(row.getByText("Set", { exact: true })).toBeVisible();
    // What the browser can check shows on its field before anything is sent, and the checks
    // tick off while typing.
    await current.fill(account.password);
    await next.fill("short");
    await expect(page.getByRole("meter", { name: "Password strength" })).toHaveAttribute(
      "aria-valuetext",
      "Too short",
    );
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByText("Use at least 8 characters.").first()).toBeVisible();
    await expect(next).toBeFocused();
    // A wrong current password is refused on its field, and keeps what was typed.
    await current.fill("not my password");
    await next.fill("a brand new password");
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(
      page.getByText("That isn't your current password. Try again, or use an email code.").first(),
    ).toBeVisible();
    await expect(next).toHaveValue("a brand new password");
    // An outage says so and keeps the form.
    await page.route("**/api/account/password", (route) =>
      route.fulfill({ status: 503, body: "" }),
    );
    await current.fill(account.password);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(
      page
        .locator("main")
        .getByRole("alert")
        .filter({ hasText: "We couldn't reach Dexera. Check your connection and try again." }),
    ).toBeVisible();
    await expect(page.getByText("That isn't your current password.")).toHaveCount(0);
    await expect(current).toHaveValue(account.password);
    await page.unroute("**/api/account/password");

    await page.getByRole("button", { name: "Save password" }).click();
    await expect(row).toContainText("Saved. Your other devices are signed out.");
    await expect(page.getByText("Password changed", { exact: true })).toBeVisible();
    await expect(current).toHaveCount(0);
    expect(await fitsViewport(page)).toBe(true);
    await testInfo.attach("password-saved", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    // This page has the new session; the other device does not, and only the new password works.
    expect((await page.request.get("/api/chat/blocks")).status()).toBe(200);
    expect((await request.get("/api/chat/blocks")).status()).toBe(401);
    for (const [password, status] of [
      [account.password, 401],
      ["a brand new password", 200],
    ] as const) {
      const signedIn = await request.post("/api/auth/password", {
        data: { login: account.email, password },
        headers: origin,
      });
      expect(signedIn.status(), password).toBe(status);
    }

    // A forgotten password is replaced with an emailed code instead.
    await page.getByRole("button", { name: "Change password" }).click();
    const sent = codeCount(account.email);
    // The code takes the current password's place and is sent at once.
    await page.getByRole("button", { name: "Forgot it? Use an email code" }).click();
    await expect(page.getByLabel("Current password", { exact: true })).toHaveCount(0);
    await expect(async () => {
      // The sign-up code's resend wait may refuse the first one.
      const again = page.getByRole("button", { name: "Email me a code" });
      if (await again.isVisible()) await again.click();
      await expect(page.getByText(`Enter the code we sent to ${account.email}`)).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 45_000, intervals: [5_000] });
    await expect(
      page.getByRole("button", { name: "Use your current password instead" }),
    ).toBeVisible();
    const code = await latestCode(account.email, sent);
    await page.keyboard.type(String((Number(code) + 1) % 1_000_000).padStart(6, "0"));
    await page.getByLabel("New password", { exact: true }).fill("a third password");
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(
      page
        .getByText("That code didn't match or has expired. Check the latest email and try again.")
        .first(),
    ).toBeVisible();
    // The new password stays while the code is corrected.
    await expect(page.getByLabel("New password", { exact: true })).toHaveValue("a third password");
    await expect(page.getByLabel("Code, digit 1 of 6")).toBeFocused();
    await page.keyboard.type(code);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(row).toContainText("Saved. Your other devices are signed out.");
    const third = await request.post("/api/auth/password", {
      data: { login: account.username, password: "a third password" },
      headers: origin,
    });
    expect(third.status()).toBe(200);
  },
);

test(
  "a person without a password sets a first one with an emailed code",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    // The first code waits out the cooldown of the code that made the account.
    test.setTimeout(90_000);
    const account = passwordlessAccount(testInfo.project.name);
    const origin = { Origin: new URL(baseURL ?? "http://127.0.0.1").origin };
    // Signs in with a code, as such an account does.
    const before = codeCount(account.email);
    await expect(async () => {
      const sent = await page.request.post("/api/auth/code", {
        data: { email: account.email },
        headers: origin,
      });
      expect(sent.status()).toBe(202);
    }).toPass({ timeout: 45_000, intervals: [5_000] });
    const signIn = await page.request.post("/api/auth/session", {
      data: { email: account.email, code: await latestCode(account.email, before) },
      headers: origin,
    });
    expect(signIn.status()).toBe(200);

    await page.goto("/dashboard/settings");
    await hydrated(page);
    const row = page.getByRole("group", { name: "Password" });
    await expect(row).toContainText("Not set");
    await expect(row).toContainText("You sign in with email codes.");
    await page.getByRole("button", { name: "Set password" }).click();
    // A first password needs a fresh code: there is no current password to choose.
    await expect(page.getByLabel("Current password", { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Use your current password instead" }),
    ).toHaveCount(0);
    await expect(page.getByText(`We'll email a code to ${account.email}`)).toBeVisible();
    const sent = codeCount(account.email);
    await expect(async () => {
      await page.getByRole("button", { name: "Email me a code" }).click();
      await expect(page.getByText(`Enter the code we sent to ${account.email}`)).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 45_000, intervals: [5_000] });
    await expect(
      page.getByRole("button", { name: /Resend code, available in \d+ seconds/ }),
    ).toBeVisible();
    await page.keyboard.type(await latestCode(account.email, sent));
    // A whole code moves on to the new password.
    const password = page.getByRole("textbox", { name: "Password", exact: true });
    await expect(password).toBeFocused();
    await password.fill("Granite peaks 42!");
    await expect(page.getByRole("meter", { name: "Password strength" })).toHaveAttribute(
      "aria-valuetext",
      "Strong",
    );
    expect(await fitsViewport(page)).toBe(true);
    await testInfo.attach("first-password", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByText("Password set", { exact: true })).toBeVisible();
    await expect(row).toContainText("Saved. Your other devices are signed out.");
    await expect(row.getByText("Set", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Change password" })).toBeVisible();
    const signedIn = await page.request.post("/api/auth/password", {
      data: { login: account.username, password: "Granite peaks 42!" },
      headers: origin,
    });
    expect(signedIn.status()).toBe(200);
  },
);
