import type { Page } from "@playwright/test";
import {
  codeCount,
  expect,
  fitsViewport,
  hydrated,
  latestCode,
  newAccount,
  PHONE,
  signUp,
  test,
} from "./fixtures";

const SESSION_COOKIE = "__Host-dexera_session";
/** A token of the right shape that no session has. */
const DEAD_TOKEN = "d".repeat(43);

/** Opens sign in on its email code step and asks for a code. */
async function requestCode(page: Page, email: string) {
  await page.goto("/login");
  await hydrated(page);
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
}

/** Fills sign up's form and continues to the code step. */
async function startSignUp(page: Page, account: ReturnType<typeof newAccount>) {
  await page.goto("/signup");
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await page.getByRole("textbox", { name: "Username" }).fill(account.username);
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(account.email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Continue" }).click();
}

/** Signed in: the dashboard opened by itself, with no screen to press through. */
async function onDashboard(page: Page, path = "/dashboard/terminal") {
  await expect(page).toHaveURL(new RegExp(`${path.replaceAll("/", "\\/")}(\\?|$)`));
  await expect(page.getByRole("link", { name: /open the dashboard/i })).toHaveCount(0);
}

/** Signs out as the dashboard does, then opens sign in. */
async function signOut(page: Page) {
  const origin = new URL(page.url()).origin;
  // Left first, once its pictures are in, so the dashboard can't notice the ended session and
  // navigate meanwhile, and no market logo is cut off. Its streams never go quiet.
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
  await page.goto("about:blank");
  const response = await page.request.delete(`${origin}/api/auth/session`, {
    headers: { Origin: origin },
  });
  expect(response.status()).toBe(204);
  await page.goto("/login");
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Sign in to Dexera" })).toBeVisible();
}

async function usePassword(page: Page, login: string, password: string) {
  await page.getByRole("button", { name: "Password", exact: true }).click();
  await page.getByRole("textbox", { name: "Username or email" }).fill(login);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test(
  "a new account signs up with a username and password, then signs in each way",
  PHONE,
  async ({ page, context }, testInfo) => {
    // The code step waits out the resend cooldown of the sign-up code.
    test.setTimeout(90_000);
    const account = newAccount(testInfo.project.name.slice(0, 6));
    await startSignUp(page, { ...account, email: account.email.toUpperCase() });
    await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
    // The expiry comes from the API's response, not from copy in the page.
    await expect(page.getByText("The code expires in 10 minutes.").first()).toBeVisible();
    // The resend waits out the cooldown and says so.
    await expect(
      page.getByRole("button", { name: /Resend code, available in \d+ seconds/ }),
    ).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
    await testInfo.attach("code-step", { body: await page.screenshot(), contentType: "image/png" });
    await page.keyboard.type(await latestCode(account.email));
    await onDashboard(page);
    await expect(page.getByText(account.username).first()).toBeAttached();

    const cookie = (await context.cookies()).find((entry) => entry.name === SESSION_COOKIE);
    expect(cookie, "Session cookie is set").toBeTruthy();
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
    expect(await page.evaluate(() => document.cookie), "Scripts cannot read the token").toBe("");
    await signOut(page);
    expect((await context.cookies()).some((entry) => entry.name === SESSION_COOKIE)).toBe(false);

    // A wrong password is refused; the username in other capitals and the right one sign in.
    await usePassword(page, account.username, "wrong password");
    await expect(
      page.getByText("That username, email or password is wrong.").first(),
    ).toBeVisible();
    await page
      .getByRole("textbox", { name: "Username or email" })
      .fill(account.username.toUpperCase());
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(account.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await onDashboard(page);
    await signOut(page);

    // The address with the password works too.
    await usePassword(page, account.email, account.password);
    await onDashboard(page);
    await signOut(page);

    // And so does an emailed code, once the sign-up code's resend cooldown has passed.
    await page.getByRole("textbox", { name: "Email", exact: true }).fill(account.email);
    const sent = codeCount(account.email);
    await expect(async () => {
      await page.getByRole("button", { name: "Email me a code" }).click();
      await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 45_000, intervals: [5_000] });
    await page.keyboard.type(await latestCode(account.email, sent));
    await onDashboard(page);
  },
);

test(
  "a signed-in visitor skips the landing, sign in and sign up pages",
  PHONE,
  async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "skip");
    for (const path of ["/", "/login", "/signup"]) {
      const response = await page.goto(path);
      await onDashboard(page);
      // Redirected on the server: the first answer was a redirect, so the page never painted.
      let first = response?.request();
      while (first?.redirectedFrom()) first = first.redirectedFrom() ?? undefined;
      expect(new URL(first?.url() ?? "").pathname, path).toBe(path);
      expect((await first?.response())?.status(), path).toBe(307);
    }
    // A safe return path is kept; anything off the dashboard is not followed.
    await page.goto("/login?next=%2Fdashboard%2Fsettings");
    await onDashboard(page, "/dashboard/settings");
    for (const unsafe of [
      "https%3A%2F%2Fevil.example",
      "%2F%2Fevil.example",
      "%2F%5Cevil.example",
      "%2Fstatus",
    ]) {
      await page.goto(`/login?next=${unsafe}`);
      await onDashboard(page);
    }
  },
);

test(
  "signing in from a dashboard page goes straight back to it",
  PHONE,
  async ({ page, request, baseURL }) => {
    const account = await signUp(request, baseURL, "back");
    await page.goto("/dashboard/settings");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fsettings$/);
    await hydrated(page);
    await usePassword(page, account.username, account.password);
    await onDashboard(page, "/dashboard/settings");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  },
);

test(
  "an expired session lands on sign in once and its cookie is cleared",
  PHONE,
  async ({ page, context, baseURL }, testInfo) => {
    const url = new URL(baseURL ?? "http://127.0.0.1");
    const dead = {
      name: SESSION_COOKIE,
      value: DEAD_TOKEN,
      domain: url.hostname,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax" as const,
    };
    await context.addCookies([dead]);
    // The landing page trusts the cookie's presence, the dashboard checks it, and sign in opens.
    await page.goto("/");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
    await expect(page.getByRole("heading", { name: "Sign in to Dexera" })).toBeVisible();
    expect((await context.cookies()).some((entry) => entry.name === SESSION_COOKIE)).toBe(false);
    await testInfo.attach("expired", { body: await page.screenshot(), contentType: "image/png" });
    // With the cookie gone, the landing page shows again: no loop.
    await page.goto("/");
    await expect(page).toHaveURL(url.origin + "/");
    await expect(
      page.getByRole("heading", { name: "Trade on-chain with a clearer view" }),
    ).toBeVisible();

    // A session that ends while a page is open goes to sign in from the next request, and back.
    const account = await signUp(page.request, baseURL, "midway");
    await page.goto("/dashboard/settings");
    await hydrated(page);
    await context.addCookies([dead]);
    // The page's own requests may notice first. Either way it ends on sign in, said once.
    try {
      await page.getByRole("button", { name: /^Username: / }).click({ timeout: 3_000 });
      await page
        .getByRole("textbox", { name: "Username" })
        .fill(`m_${account.username}`.slice(0, 20), { timeout: 3_000 });
      await page.keyboard.press("Enter");
    } catch {
      // Already on its way to sign in.
    }
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fsettings$/);
    await expect(page.getByRole("heading", { name: "Sign in to Dexera" })).toBeVisible();
    await hydrated(page);
    await usePassword(page, account.username, account.password);
    await onDashboard(page, "/dashboard/settings");
  },
);

test(
  "a forgotten password is reset with an emailed code and signs in",
  PHONE,
  async ({ page, baseURL }, testInfo) => {
    // The sign-up code's resend wait passes before the reset code is sent.
    test.setTimeout(90_000);
    const account = await signUp(page.request, baseURL, "forgot");
    await page.context().clearCookies();
    await page.goto("/login?next=%2Fdashboard%2Fsettings");
    await hydrated(page);
    await page.getByRole("button", { name: "Password", exact: true }).click();
    await page.getByRole("textbox", { name: "Username or email" }).fill(account.email);
    await page.getByRole("button", { name: "Forgot password?" }).click();
    await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
    // The address typed to sign in carries over.
    await expect(page.getByRole("textbox", { name: "Email", exact: true })).toHaveValue(
      account.email,
    );
    const sent = codeCount(account.email);
    await expect(async () => {
      await page.getByRole("button", { name: "Email me a code" }).click();
      await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 45_000, intervals: [5_000] });
    const code = await latestCode(account.email, sent);
    // A whole code moves on to the new password instead of sending anything.
    await page.keyboard.type(code);
    const password = page.getByRole("textbox", { name: "New password", exact: true });
    await expect(password).toBeFocused();
    await password.fill("short");
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(page.getByText("Use at least 8 characters.").first()).toBeVisible();
    await expect(password).toBeFocused();
    await password.fill("Granite peaks 42!");
    expect(await fitsViewport(page)).toBe(true);
    await testInfo.attach("reset", { body: await page.screenshot(), contentType: "image/png" });
    await page.getByRole("button", { name: "Reset password" }).click();
    await onDashboard(page, "/dashboard/settings");
    const origin = { Origin: new URL(baseURL ?? "http://127.0.0.1").origin };
    for (const [password, status] of [
      [account.password, 401],
      ["Granite peaks 42!", 200],
    ] as const) {
      const signedIn = await page.request.post("/api/auth/password", {
        data: { login: account.username, password },
        headers: origin,
      });
      expect(signedIn.status(), password).toBe(status);
    }
  },
);

test("a wrong code is rejected and the right one still creates the account", async ({
  page,
}, testInfo) => {
  const account = newAccount(`w${testInfo.project.name.slice(0, 5)}`);
  await startSignUp(page, account);
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  const code = await latestCode(account.email);
  await page.keyboard.type(String((Number(code) + 1) % 1_000_000).padStart(6, "0"));
  await expect(
    page
      .getByText("That code didn't match or has expired. Check the latest email and try again.")
      .first(),
  ).toBeVisible();
  await page.keyboard.type(code);
  await onDashboard(page);
});

test("sign up refuses a taken username before sending a code", async ({
  page,
  request,
  baseURL,
}) => {
  const taken = await signUp(request, baseURL, "taken");
  const account = { ...newAccount("second"), username: taken.username.toUpperCase() };
  await startSignUp(page, account);
  await expect(page.getByText("That username is taken. Choose another.").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  expect(codeCount(account.email)).toBe(0);
  // Rules the browser can check are shown before anything is sent.
  await page.getByRole("textbox", { name: "Username" }).fill("no spaces");
  await page.getByRole("textbox", { name: "Password", exact: true }).fill("short");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByText("Usernames are 3 to 20 letters, numbers or underscores.").first(),
  ).toBeVisible();
  await expect(page.getByText("Use at least 8 characters.").first()).toBeVisible();
  expect(codeCount(account.email)).toBe(0);
});

test("a username taken during verification restores the details and focuses the correction", async ({
  page,
  request,
  baseURL,
}) => {
  const account = newAccount("race");
  await startSignUp(page, account);
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();

  // Another person claims the name after the availability check but before confirmation.
  const competitor = { ...newAccount("rival"), username: account.username };
  const headers = { Origin: new URL(baseURL ?? "http://127.0.0.1").origin };
  const sent = await request.post("/api/auth/code", {
    data: { email: competitor.email, username: competitor.username },
    headers,
  });
  expect(sent.status()).toBe(202);
  const created = await request.post("/api/auth/registration", {
    data: { ...competitor, code: await latestCode(competitor.email) },
    headers,
  });
  expect(created.status()).toBe(200);

  await page.keyboard.type(await latestCode(account.email));
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByText("That username is taken. Choose another.").first()).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Username", exact: true })).toHaveValue(
    account.username,
  );
  await expect(page.getByRole("textbox", { name: "Username", exact: true })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Email", exact: true })).toHaveValue(
    account.email,
  );
  await expect(page.getByRole("textbox", { name: "Password", exact: true })).toHaveValue(
    account.password,
  );
});

test("signing up with an address that has an account signs in to it", async ({
  page,
  request,
  baseURL,
}) => {
  // The sign-up form's code waits out the resend cooldown of the first account's code.
  test.setTimeout(90_000);
  const existing = await signUp(request, baseURL, "again");
  const sent = codeCount(existing.email);
  await startSignUp(page, { ...newAccount("again2"), email: existing.email });
  await expect(async () => {
    if (await page.getByRole("heading", { name: "Check your inbox" }).isVisible()) return;
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 45_000, intervals: [5_000] });
  // The code proves the address, so it signs in to the account already there, by its name.
  await page.keyboard.type(await latestCode(existing.email, sent));
  await onDashboard(page);
  await expect(page.getByText(existing.username).first()).toBeAttached();
});

test("an emailed code signs in only to an existing account", async ({ page }, testInfo) => {
  const { email } = newAccount(`n${testInfo.project.name.slice(0, 5)}`);
  await requestCode(page, email);
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await page.keyboard.type(await latestCode(email));
  await expect(
    page.getByText("No account uses this email yet. Sign up to create one.").first(),
  ).toBeVisible();
});

test("a second request within the cooldown is refused", async ({ page }, testInfo) => {
  const { email } = newAccount(`l${testInfo.project.name.slice(0, 5)}`);
  await requestCode(page, email);
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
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
  const { email } = newAccount(`p${testInfo.project.name.slice(0, 5)}`);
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
  await requestCode(page, "person@example.com");
  await expect(
    page.getByText("We couldn't send the email. Try again in a moment.").first(),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sign in to Dexera" })).toBeVisible();
  // What was typed stays.
  await expect(page.getByRole("textbox", { name: "Email", exact: true })).toHaveValue(
    "person@example.com",
  );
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
  for (const path of ["/api/auth/password", "/api/auth/registration"]) {
    const forged = await request.post(path, {
      data: { login: "someone", password: "correct horse battery" },
      headers: { Origin: "https://attacker.example" },
    });
    expect(forged.status(), path).toBe(403);
  }
  const malformed = await request.post("/api/auth/code", {
    data: { address: "person@example.com" },
    headers: { Origin: origin },
  });
  expect(malformed.status()).toBe(400);
  const noPassword = await request.post("/api/auth/password", {
    data: { login: "someone" },
    headers: { Origin: origin },
  });
  expect(noPassword.status()).toBe(400);
  // A sign up without a password is refused before its code is checked.
  const passwordless = await request.post("/api/auth/registration", {
    data: { email: "person@example.com", code: "123456", username: "someone" },
    headers: { Origin: origin },
  });
  expect(passwordless.status()).toBe(400);
  expect((await passwordless.json()).error.code).toBe("invalid_password");
  // Settings refuse other sites and signed-out visitors.
  const forgedChange = await request.put("/api/account/password", {
    data: { proof: { method: "email_code", code: "123456" }, new_password: "a new password" },
    headers: { Origin: "https://attacker.example" },
  });
  expect(forgedChange.status()).toBe(403);
  const signedOutCode = await request.post("/api/account/password/code", {
    headers: { Origin: origin },
  });
  expect(signedOutCode.status()).toBe(401);
  const signedOut = await request.delete("/api/auth/session", { headers: { Origin: origin } });
  expect(signedOut.status()).toBe(204);
  // The expired route clears only a cookie the API refuses, and never leaves the site.
  const expired = await request.get("/api/auth/expired?next=https%3A%2F%2Fevil.example", {
    maxRedirects: 0,
  });
  expect(expired.status()).toBe(303);
  expect(expired.headers().location).toBe("/login");
  expect(expired.headers()["set-cookie"]).toBeUndefined();
});
