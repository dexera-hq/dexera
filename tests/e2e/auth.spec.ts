import type { Page } from "@playwright/test";
import { codeCount, expect, fitsViewport, hydrated, latestCode, test } from "./fixtures";

const SESSION_COOKIE = "__Host-dexera_session";

function address(project: string, label: string) {
  return `${label}-${project}-${Date.now()}@example.com`;
}

async function requestCode(page: Page, email: string) {
  await page.goto("/login");
  await hydrated(page);
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  // The expiry comes from the API's response, not from copy in the block.
  await expect(page.getByText("The code expires in 10 minutes.").first()).toBeVisible();
}

test("a new account signs in with an emailed code and signs out", async ({
  page,
  context,
}, testInfo) => {
  const email = address(testInfo.project.name, "new");
  await requestCode(page, email.toUpperCase());
  await page.keyboard.type(await latestCode(email));
  await expect(page.getByRole("heading", { name: "Welcome to Dexera" })).toBeVisible();
  await expect(page.getByText("Your account is ready.", { exact: true })).toBeVisible();

  const cookie = (await context.cookies()).find((entry) => entry.name === SESSION_COOKIE);
  expect(cookie, "Session cookie is set").toBeTruthy();
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
  expect(await page.evaluate(() => document.cookie), "Scripts cannot read the token").toBe("");
  expect(await fitsViewport(page)).toBe(true);
  await testInfo.attach("signed-in", { body: await page.screenshot(), contentType: "image/png" });

  await page.reload();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  // The address was typed in capitals and is stored normalized.
  await expect(page.getByText(email).first()).toBeVisible();

  await hydrated(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Dexera" })).toBeVisible();
  expect((await context.cookies()).some((entry) => entry.name === SESSION_COOKIE)).toBe(false);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in to Dexera" })).toBeVisible();
});

test("a wrong code is rejected and the right one still works", async ({ page }, testInfo) => {
  const email = address(testInfo.project.name, "wrong");
  await requestCode(page, email);
  const code = await latestCode(email);
  await page.keyboard.type(String((Number(code) + 1) % 1_000_000).padStart(6, "0"));
  await expect(
    page
      .getByText("That code didn't match or has expired. Check the latest email and try again.")
      .first(),
  ).toBeVisible();
  await page.keyboard.type(code);
  await expect(page.getByRole("heading", { name: "Welcome to Dexera" })).toBeVisible();
});

test("a second request within the cooldown is refused", async ({ page }, testInfo) => {
  const email = address(testInfo.project.name, "limit");
  await requestCode(page, email);
  await latestCode(email);
  const sent = codeCount(email);
  const response = await page.request.post("/api/auth/code", {
    data: { email },
    headers: { Origin: new URL(page.url()).origin },
  });
  expect(response.status()).toBe(429);
  expect(response.headers()["retry-after"]).toBeTruthy();
  expect((await response.json()).error.code).toBe("rate_limited");
  expect(codeCount(email)).toBe(sent);
});

test("parallel code requests for one address send a single code", async ({
  request,
  baseURL,
}, testInfo) => {
  const email = address(testInfo.project.name, "parallel");
  const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
  const responses = await Promise.all(
    Array.from({ length: 8 }, () =>
      request.post("/api/auth/code", { data: { email }, headers: { Origin: origin } }),
    ),
  );
  const statuses = responses.map((response) => response.status()).sort();
  expect(statuses).toEqual([202, 429, 429, 429, 429, 429, 429, 429]);
  expect(codeCount(email)).toBe(1);
});

test("sign in shows the server message when sending fails", async ({ page }) => {
  await page.route("**/api/auth/code", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        error: {
          code: "email_unavailable",
          message: "We couldn't send the email. Try again in a moment.",
        },
      }),
    }),
  );
  await page.goto("/login");
  await hydrated(page);
  await page.getByRole("textbox", { name: "Email" }).fill("person@example.com");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(
    page.getByText("We couldn't send the email. Try again in a moment.").first(),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sign in to Dexera" })).toBeVisible();
});

test("auth routes refuse cross-site and malformed requests", async ({ request, baseURL }) => {
  const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
  const crossSite = await request.post("/api/auth/code", {
    data: { email: "person@example.com" },
    headers: { Origin: "https://attacker.example" },
  });
  expect(crossSite.status()).toBe(403);
  const noOrigin = await request.post("/api/auth/session", {
    data: { email: "person@example.com", code: "123456" },
  });
  expect(noOrigin.status()).toBe(403);
  const malformed = await request.post("/api/auth/code", {
    data: { address: "person@example.com" },
    headers: { Origin: origin },
  });
  expect(malformed.status()).toBe(400);
  const signedOut = await request.delete("/api/auth/session", { headers: { Origin: origin } });
  expect(signedOut.status()).toBe(204);
});
