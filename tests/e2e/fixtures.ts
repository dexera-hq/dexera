import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type APIRequestContext, test as base, expect, type Page } from "@playwright/test";

export { expect };

/**
 * Every test runs on desktop; tests with this tag also run on the phone project. Tag a test
 * whose phone run checks something desktop cannot: touch, the phone navigation, the phone
 * layout or reduced motion (phones run with it), or a feature's main journey. A test that
 * only sets its own viewport widths, or checks logic and routes, runs once.
 */
export const PHONE = { tag: ["@phone"] };

export const test = base.extend<{ browserDiagnostics: undefined }>({
  browserDiagnostics: [
    async ({ page }, use, testInfo) => {
      const consoleEntries: string[] = [];
      const errors: string[] = [];
      const failedRequests: string[] = [];
      page.on("console", (entry) => consoleEntries.push(`[${entry.type()}] ${entry.text()}`));
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("requestfailed", (request) => {
        const failure = request.failure()?.errorText ?? "";
        // Media downloads and link prefetches are cancelled when a test ends or navigates, and
        // the terminal cancels market requests and streams when the market or interval changes.
        // Chromium also reports ERR_ABORTED for every fetch body read with getReader(), even one
        // read to the end, so event streams (market updates, assistant replies, chat rooms, alerts) are
        // exempt; the tests assert their content instead. Leaving a chat room cancels its loads.
        const url = new URL(request.url());
        const cancelled =
          failure.includes("ERR_ABORTED") &&
          (request.resourceType() === "media" ||
            url.searchParams.has("_rsc") ||
            url.pathname.startsWith("/api/market/") ||
            url.pathname === "/api/assistant" ||
            (request.method() === "GET" && url.pathname.startsWith("/api/portfolio")) ||
            (request.method() === "GET" && url.pathname.startsWith("/api/chat/")) ||
            (request.method() === "GET" && url.pathname.startsWith("/api/watchlists")) ||
            // Every dashboard page streams alerts, and leaving the page ends the stream.
            url.pathname === "/api/alerts/stream");
        if (cancelled) return;
        failedRequests.push(`${request.method()} ${request.url()}: ${failure}`);
      });
      await use(undefined);
      await testInfo.attach("browser-diagnostics", {
        body: JSON.stringify(
          { console: consoleEntries, pageErrors: errors, failedRequests },
          null,
          2,
        ),
        contentType: "application/json",
      });
      expect(errors, "No uncaught browser errors").toEqual([]);
      expect(failedRequests, "No failed network requests").toEqual([]);
    },
    { auto: true },
  ],
});

function loggedCodes(email: string): string[] {
  const directory = process.env.DEXERA_ARTIFACT_DIR;
  if (!directory) throw new Error("DEXERA_ARTIFACT_DIR is not set");
  return readFileSync(resolve(directory, "api.log"), "utf8")
    .split("\n")
    .filter((line) => line.includes('"local_sign_in_code"') && line.includes(`"to":"${email}"`))
    .map((line) => /"code":"(\d{6})"/.exec(line)?.[1])
    .filter((code): code is string => Boolean(code));
}

/** Codes the local API logged for an address (EMAIL_DELIVERY=log). */
export function codeCount(email: string): number {
  return loggedCodes(email).length;
}

/** Waits for the newest code the local API logged for an address. */
export async function latestCode(email: string, after = 0): Promise<string> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const codes = loggedCodes(email);
    const code = codes[codes.length - 1];
    if (codes.length > after && code) return code;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`No sign-in code was logged for ${email}`);
}

/** Controlled fields reset when React hydrates, so wait before typing. */
export async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    Object.keys(document.querySelector("button") ?? {}).some((key) => key.startsWith("__react")),
  );
}

/** Waits until the page has finished loading, so leaving it aborts none of its files. */
export async function settled(page: Page) {
  await page.waitForLoadState("networkidle");
}

export async function fitsViewport(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A new account's details: a unique address and username (within 20 characters). */
export function newAccount(label: string) {
  const id = unique();
  return {
    email: `${label}-${id}@example.com`,
    username: `${label.slice(0, 6)}_${id}`,
  };
}

/** Signs a new account up through the web routes; the session cookie lands in `request`'s context. */
export async function signUp(
  request: APIRequestContext,
  baseURL: string | undefined,
  label: string,
) {
  const account = newAccount(label);
  const headers = { Origin: new URL(baseURL ?? "http://127.0.0.1").origin };
  const sent = await request.post("/api/auth/code", {
    data: { email: account.email, username: account.username },
    headers,
  });
  expect(sent.status()).toBe(202);
  const code = await latestCode(account.email);
  const created = await request.post("/api/auth/registration", {
    data: { ...account, code },
    headers,
  });
  expect(created.status()).toBe(200);
  return account;
}
