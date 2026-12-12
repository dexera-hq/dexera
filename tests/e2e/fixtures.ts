import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type APIRequestContext,
  test as base,
  expect,
  type Page,
  type Request,
} from "@playwright/test";
import { CRONS } from "../../scripts/cloudflare.mjs";
import { portsFor, runCron as runApiCron } from "../../scripts/runtime.mjs";

export { expect };

/**
 * Every test runs on desktop; tests with this tag also run on the phone project. Tag a test
 * whose phone run checks something desktop cannot: touch, the phone navigation, the phone
 * layout or reduced motion (phones run with it), or a feature's main journey. A test that
 * only sets its own viewport widths, or checks logic and routes, runs once.
 */
export const PHONE = { tag: ["@phone"] };

// Only the specific in-flight request deliberately cancelled by a test is exempt.
const expectedAborts = new WeakSet<Request>();
export const expectRequestAbort = (request: Request) => expectedAborts.add(request);

export const test = base.extend<{ browserDiagnostics: undefined }>({
  browserDiagnostics: [
    async ({ page }, use, testInfo) => {
      const consoleEntries: string[] = [];
      const errors: string[] = [];
      const failedRequests: string[] = [];
      page.on("console", (entry) => consoleEntries.push(`[${entry.type()}] ${entry.text()}`));
      const requests = new Set<Request>();
      pending.set(page, requests);
      page.on("request", (request) => {
        requests.add(request);
        requestCounts.set(page, (requestCounts.get(page) ?? 0) + 1);
      });
      page.on("requestfinished", (request) => requests.delete(request));
      page.on("requestfailed", (request) => requests.delete(request));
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
          (expectedAborts.has(request) ||
            request.resourceType() === "media" ||
            url.searchParams.has("_rsc") ||
            url.pathname.startsWith("/api/market/") ||
            url.pathname === "/api/assistant" ||
            (request.method() === "GET" && url.pathname.startsWith("/api/portfolio")) ||
            (request.method() === "GET" && url.pathname.startsWith("/api/chat/")) ||
            (request.method() === "GET" && url.pathname.startsWith("/api/moderation/")) ||
            (request.method() === "GET" && url.pathname.startsWith("/api/watchlists")) ||
            // A new filter or window cancels the news it was loading.
            (request.method() === "GET" && url.pathname.startsWith("/api/intelligence/")) ||
            // Every dashboard page checks for alerts and notifications, and leaving it cancels
            // the check in flight.
            (request.method() === "GET" && url.pathname === "/api/alerts/changes") ||
            (request.method() === "GET" && url.pathname === "/api/notifications"));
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

/** Where the one admin's cookies are kept for the tests that act as staff. */
export function adminState(): string {
  const directory = process.env.DEXERA_ARTIFACT_DIR;
  if (!directory) throw new Error("DEXERA_ARTIFACT_DIR is not set");
  return resolve(directory, "admin.json");
}

/** Where global setup keeps the passwordless account made for a project (`makePasswordless`). */
export function passwordlessFile(project: string): string {
  const directory = process.env.DEXERA_ARTIFACT_DIR;
  if (!directory) throw new Error("DEXERA_ARTIFACT_DIR is not set");
  return resolve(directory, `passwordless-${project}.json`);
}

/** The project's account without a password, made by global setup. */
export function passwordlessAccount(project: string): ReturnType<typeof newAccount> {
  return JSON.parse(readFileSync(passwordlessFile(project), "utf8"));
}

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

/** Each page's requests under way, and how many it has made, kept by `browserDiagnostics`. */
const pending = new WeakMap<Page, Set<Request>>();
const requestCounts = new WeakMap<Page, number>();

/**
 * Waits until the page has loaded and requested nothing for half a second, so leaving it aborts
 * none of its files. Playwright's `networkidle` belongs to the document: after a client-side
 * navigation it has already passed, whatever the new route is still loading. A page that keeps
 * a stream open never settles.
 */
export async function settled(page: Page) {
  await page.waitForLoadState();
  const requests = pending.get(page);
  if (!requests) throw new Error("settled needs the browserDiagnostics fixture's page");
  let quietSince = Date.now();
  let seen = requestCounts.get(page);
  await expect(async () => {
    const count = requestCounts.get(page);
    if (requests.size > 0 || count !== seen) quietSince = Date.now();
    seen = count;
    expect(Date.now() - quietSince, "Milliseconds without a request").toBeGreaterThanOrEqual(500);
  }).toPass({ timeout: 15_000, intervals: [50] });
}

/** Waits for `count` animation frames, so the page has rendered and run its observers since. */
export async function frames(page: Page, count: number) {
  await page.evaluate(async (count) => {
    for (let left = count; left > 0; left -= 1) await new Promise(requestAnimationFrame);
  }, count);
}

export async function fitsViewport(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

/** The password every account made by `signUp` has. */
export const PASSWORD = "correct horse battery";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A new account's details: a unique address and username (within 20 characters). */
export function newAccount(label: string) {
  const id = unique();
  return {
    email: `${label}-${id}@example.com`,
    username: `${label.slice(0, 6)}_${id}`,
    password: PASSWORD,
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

/** Opens the terminal and waits until its chart is live. */
export async function openTerminal(page: Page, query = "") {
  await page.goto(`/dashboard/terminal${query}`);
  await hydrated(page);
  // Match the live state exactly: "Connecting to live prices" precedes chart readiness.
  await expect(page.getByRole("status").getByText("Live prices", { exact: true })).toBeVisible();
  await expect(page.getByRole("figure").locator("canvas").first()).toBeVisible();
}

/** Adds up the layout shift nobody caused, on every page loaded from now on. */
export async function watchShift(page: Page) {
  await page.addInitScript(() => {
    const seen = { shift: 0 };
    Object.assign(window, { __shift: seen });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[]) {
        if (!entry.hadRecentInput) seen.shift += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

export const shiftSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __shift: { shift: number } }).__shift.shift);

/** Runs the API's scheduled handler for `cron`, scheduled at `time` when given. */
async function runCron(cron: string, time?: number) {
  const { api } = portsFor(resolve(import.meta.dirname, "../.."));
  await runApiCron(api, cron, { time });
}

/**
 * Evaluates every armed alert now, as the per-minute cron does in production (the test stack
 * runs no schedule of its own), then has `page` check at once, as a tab does when it is focused.
 */
export async function evaluateAlerts(page: Page) {
  await runAlertCron();
  await checkNow(page);
}

/** Runs the alert job's own per-minute cron now. */
export async function runAlertCron() {
  await runCron(CRONS.alerts);
}

/** Has `page` check for new alerts and notifications at once, as focusing the tab does. */
export async function checkNow(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

/** Runs the news cron until the simulated wire's latest stories are all stored: a run keeps ten. */
export async function ingestNews() {
  for (let run = 0; run < 3; run += 1) await runCron(CRONS.news);
}

/**
 * Fills positioning, statistics, funding and the banks' meetings from the mocks: the financial
 * and commodity reports (minutes 3 and 33, a page of a hundred rows a run, until each reaches this
 * week), Bitcoin's and Ether's statistics (minute 13) and funding (minute 8), one market a run in
 * tracked order, then the ECB's and the BoJ's meeting pages (minutes 7 and 37). Each runs the
 * per-minute cron at that minute past the hour, which picks the job that minute is for.
 */
export async function ingestContext() {
  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const runs = [...Array(18).fill(3), ...Array(7).fill(33), 13, 13, 8, 8, 7, 37];
  for (const minute of runs) await runCron(CRONS.market_sync, hour + minute * 60_000);
  // Sweep active + all four horizon slices of the mock economic calendar.
  for (let run = 0; run < 4; run += 1) await runCron(CRONS.economic_calendar);
}

/** One of Intelligence's sections in its navigation: the rail on a wide page, the strip
 *  otherwise. Only the one shown is found. */
export const intelligenceSection = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Intelligence sections" })
    .getByRole("link", { name, exact: true });

/** Signs a new account up and opens Intelligence on the section named `section` from its
 *  navigation, ready for input: once the section has eased in. A click while it still moves
 *  finds its target unstable, and Playwright's retry scrolls the target to the viewport's end. */
export async function openIntelligence(
  page: Page,
  baseURL: string | undefined,
  label: string,
  section?: string,
) {
  await signUp(page.request, baseURL, label);
  await page.goto("/dashboard/intelligence");
  await hydrated(page);
  if (section) {
    await intelligenceSection(page, section).click();
    await expect(intelligenceSection(page, section)).toHaveAttribute("aria-current", "page");
    await page.locator(`main section[aria-label="${section}"]`).evaluate(async (node) => {
      await Promise.all(node.getAnimations().map((run) => run.finished));
    });
  }
}
