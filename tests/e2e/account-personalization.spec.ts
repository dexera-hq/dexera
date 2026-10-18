import type { Page } from "@playwright/test";
import { API_LIMITS } from "../../packages/api-client/src/generated/contract";
import { expect, PASSWORD, signUp, test } from "./fixtures";

/** Browser requests send the same Secure loopback cookie and Origin as the forms. */
async function putInBrowser(page: Page, path: string, body: Record<string, string>) {
  return page.evaluate(
    async ({ path, body }) => {
      const response = await fetch(path, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      await response.text();
      return response.status;
    },
    { path, body },
  );
}

test("a large photo is resized before upload and persists", async ({ page }, testInfo) => {
  await signUp(page.request, testInfo.project.use.baseURL, "resize");
  await page.goto("/dashboard/settings");
  const image = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 900;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No canvas");
    const pixels = ctx.createImageData(1200, 900);
    let seed = 123;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (1664525 * seed + 1013904223) >>> 0;
      pixels.data[i] = seed & 255;
      pixels.data[i + 1] = (seed >>> 8) & 255;
      pixels.data[i + 2] = (seed >>> 16) & 255;
      pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1] ?? "";
  });
  const buffer = Buffer.from(image, "base64");
  expect(buffer.length).toBeGreaterThan(API_LIMITS.avatar_bytes);
  await page
    .getByLabel("Choose a profile photo")
    .setInputFiles({ name: "camera-photo.png", mimeType: "image/png", buffer });
  await expect(page.getByRole("button", { name: "Save photo", exact: true })).toBeEnabled();
  const preview = await page.locator("main img").evaluate(async (node: HTMLImageElement) => {
    await node.decode();
    return { width: node.naturalWidth, height: node.naturalHeight };
  });
  expect(preview).toEqual({ width: 256, height: 192 });
  const upload = page.waitForRequest(
    (request) => request.url().endsWith("/api/account/avatar") && request.method() === "PUT",
  );
  await page.getByRole("button", { name: "Save photo", exact: true }).click();
  const sent = (await upload).postDataJSON() as { image: string };
  expect(Buffer.from(sent.image, "base64").length).toBeLessThanOrEqual(API_LIMITS.avatar_bytes);
  await expect(page.locator("main img")).toHaveAttribute("src", /\/api\/avatars\//);
  const src = await page.locator("main img").getAttribute("src");
  await page.reload();
  await expect(page.locator("main img")).toHaveAttribute("src", src ?? "");
});

test("username updates validate, survive reload and change sign-in", async ({
  page,
  browser,
}, testInfo) => {
  const account = await signUp(page.request, testInfo.project.use.baseURL, "rename");
  await page.goto("/dashboard/settings");
  const form = page.getByRole("region", { name: "Username", exact: true });
  const name = form.getByRole("textbox", { name: "Username", exact: true });
  await name.fill("x");
  await form.getByRole("button", { name: "Save username" }).click();
  await expect(form.getByText(/Use 3 to 20/).first()).toBeVisible();
  await name.fill("support");
  await form.getByRole("button", { name: "Save username" }).click();
  await expect(form.getByText("That username is taken. Choose another.").first()).toBeVisible();
  const takenContext = await browser.newContext();
  const taken = await signUp(takenContext.request, testInfo.project.use.baseURL, "taken");
  await takenContext.close();
  await name.fill(taken.username);
  await form.getByRole("button", { name: "Save username" }).click();
  await expect(form.getByText("That username is taken. Choose another.").first()).toBeVisible();
  const renamed = `u_${account.username.slice(-15)}`;
  await name.fill(renamed);
  await page.route("**/api/account/username", (route) =>
    route.fulfill({ status: 503, body: "Unavailable" }),
  );
  await form.getByRole("button", { name: "Save username" }).click();
  await expect(form.getByText(/couldn't reach Dexera/).first()).toBeVisible();
  await expect(name).toHaveValue(renamed);
  await page.unroute("**/api/account/username");
  await form.getByRole("button", { name: "Save username" }).click();
  await expect(form.getByRole("status")).toContainText("Username saved.");
  await expect(
    page
      .getByRole("button", { name: `Account menu, ${renamed}`, exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await page.reload();
  await expect(name).toHaveValue(renamed);
  const headers = { Origin: new URL(testInfo.project.use.baseURL!).origin };
  expect(
    (
      await page.request.put("/api/account/username", {
        headers: { Origin: "https://other.invalid" },
        data: { username: "blocked" },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await page.request.post("/api/auth/password", {
        headers,
        data: { login: account.username, password: PASSWORD },
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await page.request.post("/api/auth/password", {
        headers,
        data: { login: renamed, password: PASSWORD },
      })
    ).status(),
  ).toBe(200);
});

test("password changes verify current password, rotate cookies and revoke other sessions", async ({
  page,
  browser,
}, testInfo) => {
  const account = await signUp(page.request, testInfo.project.use.baseURL, "passwd");
  const baseURL = testInfo.project.use.baseURL!;
  const other = await browser.newContext({ baseURL });
  const headers = { Origin: new URL(baseURL).origin };
  expect(
    (
      await other.request.post("/api/auth/password", {
        headers,
        data: { login: account.username, password: PASSWORD },
      })
    ).status(),
  ).toBe(200);
  const oldCookie = (await page.context().cookies()).find(
    (cookie) => cookie.name === "__Host-dexera_session",
  )!.value;
  await page.goto("/dashboard/settings");
  await page.getByRole("tab", { name: "Security", exact: true }).click();
  const form = page.getByRole("region", { name: "Password", exact: true });
  await form.getByLabel("Current password", { exact: true }).fill("wrong password");
  await form.getByLabel("New password", { exact: true }).fill("a new secure test password");
  await form.getByLabel("Confirm new password", { exact: true }).fill("does not match");
  await form.getByRole("button", { name: "Change password" }).click();
  await expect(form.getByText("The passwords do not match.").first()).toBeVisible();
  await form.getByLabel("Confirm new password", { exact: true }).fill("a new secure test password");
  await form.getByRole("button", { name: "Change password" }).click();
  await expect(form.getByRole("alert")).toContainText("The current password is incorrect.");
  await expect(page).toHaveURL(/\/dashboard\/settings$/);
  await form.getByLabel("Current password", { exact: true }).fill(PASSWORD);
  await page.route("**/api/account/password", (route) =>
    route.fulfill({ status: 503, body: "Unavailable" }),
  );
  await form.getByRole("button", { name: "Change password" }).click();
  await expect(form.getByRole("alert")).toContainText(/couldn't reach Dexera/);
  await expect(form.getByLabel("New password", { exact: true })).toHaveValue(
    "a new secure test password",
  );
  await page.unroute("**/api/account/password");
  await form.getByRole("button", { name: "Change password" }).click();
  await expect(page).toHaveURL(/password=updated/);
  await expect(form.getByRole("status")).toContainText("Password changed.");
  await expect(form.getByLabel("Current password", { exact: true })).toHaveValue("");
  await expect(form.getByLabel("New password", { exact: true })).toHaveValue("");
  const fresh = (await page.context().cookies()).find(
    (cookie) => cookie.name === "__Host-dexera_session",
  )!;
  expect(fresh.value).not.toBe(oldCookie);
  expect(fresh.httpOnly).toBe(true);
  expect(fresh.secure).toBe(true);
  const expired = await other.newPage();
  await expired.goto("/dashboard/settings");
  await expect(expired).toHaveURL(/\/login\?next=/);
  expect(
    (
      await page.request.put("/api/account/password", {
        headers: { Origin: "https://other.invalid" },
        data: { current_password: PASSWORD, new_password: "blocked password" },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await page.request.post("/api/auth/password", {
        headers,
        data: { login: account.username, password: PASSWORD },
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await page.request.post("/api/auth/password", {
        headers,
        data: { login: account.username, password: "a new secure test password" },
      })
    ).status(),
  ).toBe(200);
  await other.close();
});

test("concurrent account writes keep one username owner and one password winner", async ({
  page,
  browser,
}, testInfo) => {
  const baseURL = testInfo.project.use.baseURL!;
  const account = await signUp(page.request, baseURL, "race");
  const other = await browser.newContext({ baseURL });
  try {
    await signUp(other.request, baseURL, "rival");
    await page.goto("/dashboard/settings");
    const rival = await other.newPage();
    await rival.goto("/dashboard/settings");
    const headers = { Origin: new URL(baseURL).origin };
    const username = `r_${account.username.slice(-15)}`;
    const claims = await Promise.all([
      putInBrowser(page, "/api/account/username", { username }),
      putInBrowser(rival, "/api/account/username", { username: username.toUpperCase() }),
    ]);
    expect(claims.sort()).toEqual([200, 409]);
    const choices = ["first concurrent new password", "second concurrent new password"];
    const changes = await Promise.all(
      choices.map((password) =>
        putInBrowser(page, "/api/account/password", {
          current_password: PASSWORD,
          new_password: password,
        }),
      ),
    );
    expect(changes.filter((status) => status === 200)).toHaveLength(1);
    expect([401, 403, 409]).toContain(changes.find((status) => status !== 200));
    await page.goto("/dashboard/settings");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    const password = choices[changes.findIndex((status) => status === 200)];
    expect(
      (
        await page.request.post("/api/auth/password", {
          headers,
          data: { login: account.email, password },
        })
      ).status(),
    ).toBe(200);
    expect(
      (
        await page.request.post("/api/auth/password", {
          headers,
          data: { login: account.email, password: PASSWORD },
        })
      ).status(),
    ).toBe(401);
  } finally {
    await other.close();
  }
});
