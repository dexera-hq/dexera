import type { APIRequestContext, Page, PlaywrightWorkerArgs } from "@playwright/test";
import { adminState, expect, hydrated, PHONE, signUp, test } from "./fixtures";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The one admin, whom `global-setup.ts` made. */
const asAdmin = { storageState: adminState() };

/** Someone else's requests: signed in as nobody yet. */
const someone = (playwright: PlaywrightWorkerArgs["playwright"], baseURL: string | undefined) =>
  playwright.request.newContext({
    baseURL: baseURL ?? "",
    storageState: { cookies: [], origins: [] },
  });

const post = async (
  request: APIRequestContext,
  baseURL: string | undefined,
  path: string,
  data: unknown,
  status: number,
) => {
  const headers = { Origin: new URL(baseURL ?? "http://127.0.0.1").origin };
  const response = await request.post(path, { data, headers });
  expect(response.status(), path).toBe(status);
  return response;
};

/** A room where a guest's message was reported by the room's owner. */
async function reported(
  guest: APIRequestContext,
  owner: APIRequestContext,
  baseURL: string | undefined,
  password?: string,
) {
  const author = await signUp(guest, baseURL, "guest");
  const reporter = await signUp(owner, baseURL, "owner");
  const name = `Hall ${unique()}`;
  const made = await post(
    owner,
    baseURL,
    "/api/chat/rooms",
    { name, ...(password ? { password } : {}) },
    201,
  );
  const room = ((await made.json()) as { id: string }).id;
  if (password) {
    const headers = { Origin: new URL(baseURL ?? "http://127.0.0.1").origin };
    const joined = await guest.post(`/api/chat/memberships`, {
      data: { name, password },
      headers,
    });
    expect(joined.ok()).toBe(true);
  }
  const body = `pay me first ${unique()}`;
  const sent = await post(guest, baseURL, `/api/chat/rooms/${room}/messages`, { body }, 201);
  const message = ((await sent.json()) as { id: number }).id;
  await post(
    owner,
    baseURL,
    "/api/chat/reports",
    {
      subject: { kind: "message", message },
      room,
      reason: "scam",
      note: "asked me for money",
    },
    204,
  );
  return { name, author, reporter, body, room };
}

async function openModeration(page: Page) {
  await page.goto("/dashboard/moderation");
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Moderation", exact: true })).toBeVisible();
}

const view = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

test("members have no Moderation page", PHONE, async ({ page, baseURL, isMobile }) => {
  await signUp(page.request, baseURL, "member");
  const response = await page.goto("/dashboard/moderation");
  expect(response?.status()).toBe(404);
  for (const path of ["reports", "staff", "audit"])
    expect((await page.request.get(`/api/moderation/${path}`)).status()).toBe(404);
  await page.goto("/dashboard/portfolio");
  await hydrated(page);
  if (isMobile) await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.getByRole("link", { name: "Portfolio" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Moderation" })).toHaveCount(0);
});

test.describe("as staff", () => {
  test.use(asAdmin);

  test(
    "staff open a report, delete its message, resolve it, undo that, suspend its author and read the log",
    PHONE,
    async ({ page, playwright, baseURL, isMobile }) => {
      test.setTimeout(120_000);
      const guest = await someone(playwright, baseURL);
      const owner = await someone(playwright, baseURL);
      const { name, author, reporter, body, room } = await reported(guest, owner, baseURL);
      await page.goto("/dashboard/portfolio");
      await hydrated(page);
      if (isMobile) await page.getByRole("button", { name: "Open navigation" }).click();
      await page.getByRole("link", { name: "Moderation" }).click();
      await expect(page.getByRole("heading", { name: "Moderation", exact: true })).toBeVisible();
      const row = page
        .getByRole("list", { name: "Open reports" })
        .getByRole("listitem")
        .filter({ hasText: name });
      await expect(row.getByText(body)).toBeVisible();
      await row.getByRole("button", { name: /^Open report/ }).click();
      const back = page.getByRole("button", { name: "All reports" });
      if (isMobile) await expect(back).toBeFocused();
      const scene = page.getByRole("region", { name: "In the conversation" });
      await expect(scene.getByText(body)).toBeVisible();
      const by = page.getByRole("region", { name: "Reported by" });
      await expect(by.getByText(reporter.username).first()).toBeVisible();
      await expect(by.getByText("asked me for money")).toBeVisible();

      // Nothing wrong: one press, and its undo brings the report back, open.
      const dialog = page.getByRole("dialog");
      const nothing = page.getByRole("button", { name: /^No violation/ });
      await nothing.click();
      await expect(row).toHaveCount(0);
      await page.getByRole("button", { name: "Undo", exact: true }).last().click();
      await expect(scene.getByText(body)).toBeVisible();
      await expect(nothing).toBeVisible();

      // Closing the dialog before it is carried out decides nothing.
      const breaks = page.getByRole("button", { name: /^Breaks the rules/ });
      await breaks.click();
      await dialog.getByRole("button", { name: /^Delete message/ }).click();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);

      // A question at a time, then everything it does.
      await breaks.click();
      await dialog.getByRole("button", { name: /^Keep it/ }).click();
      await dialog.getByRole("button", { name: "Back" }).click();
      await dialog.getByRole("button", { name: /^Delete message/ }).click();
      const dial = dialog.getByRole("slider", { name: `Suspend ${author.username}` });
      await dial.focus();
      await dial.press("ArrowRight");
      await dial.press("ArrowRight");
      await dialog.getByRole("button", { name: "Continue" }).click();
      await expect(
        dialog.getByRole("list", { name: "What happens" }).getByRole("listitem"),
      ).toHaveText(["Delete the message", `Suspend ${author.username} for 1 week`]);
      await dialog.getByLabel("Reason (optional)").fill("warned them");
      const carry = dialog.getByRole("button", { name: "Hold to confirm" });
      // A tap is not enough.
      await carry.click();
      await expect(carry).toBeVisible();
      await carry.click({ delay: 1_500 });
      await expect(dialog).toHaveCount(0);
      await expect(row).toHaveCount(0);
      const left = await owner.get(`/api/chat/rooms/${room}/messages`);
      expect(await left.text()).not.toContain(body);
      const headers = { Origin: new URL(baseURL ?? "").origin };
      const barred = await guest.post(`/api/chat/rooms/${room}/messages`, {
        data: { body: "still here" },
        headers,
      });
      expect(barred.status()).toBe(403);
      // It waits among the closed ones, with its note; its message is kept there.
      if (isMobile && (await back.isVisible())) await back.click();
      await view(page, "Closed");
      await page
        .getByRole("list", { name: "Closed reports" })
        .getByRole("listitem")
        .filter({ hasText: name })
        .getByRole("button")
        .click();
      await expect(scene.getByText(body)).toBeVisible();
      await expect(page.getByText("warned them")).toBeVisible();
      await page.getByRole("button", { name: "Reopen", exact: true }).click();
      await expect(page.getByText("Report reopened")).toBeVisible();
      await view(page, "Log");
      const log = page.getByRole("region", { name: "Log" });
      for (const done of [
        `suspended ${author.username}`,
        `opened a report about ${author.username}`,
        `deleted a message by ${author.username}`,
      ])
        await expect(log.getByText(done).first()).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      await guest.dispose();
      await owner.dispose();
    },
  );

  test("a private room's report shows its message alone, once opened", async ({
    page,
    playwright,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const guest = await playwright.request.newContext({ baseURL: baseURL ?? "" });
    const owner = await playwright.request.newContext({ baseURL: baseURL ?? "" });
    const { author, body, room } = await reported(guest, owner, baseURL, "correct horse battery");
    expect((await page.request.get(`/api/chat/rooms/${room}/messages`)).status()).toBe(404);
    await openModeration(page);
    const row = page
      .getByRole("list", { name: "Open reports" })
      .getByRole("listitem")
      .filter({ hasText: author.username });
    await expect(row.getByText("Private room")).toBeVisible();
    await expect(row.getByText(body)).toHaveCount(0);
    await row.getByRole("button", { name: /^Open report/ }).click();
    const scene = page.getByRole("region", { name: "In the conversation" });
    await expect(scene.getByText(body)).toBeVisible();
    await expect(scene.getByRole("time")).toHaveCount(1);
    await guest.dispose();
    await owner.dispose();
  });

  test(
    "an admin makes someone a moderator and takes it back, and an outage can be retried",
    PHONE,
    async ({ page, playwright, baseURL }) => {
      test.setTimeout(90_000);
      const other = await someone(playwright, baseURL);
      const helper = await signUp(other, baseURL, "helper");
      await page.route("**/api/moderation/reports", (route) => route.fulfill({ status: 503 }), {
        times: 1,
      });
      await openModeration(page);
      await page.getByRole("button", { name: /try again|retry/i }).click();
      await expect(page.getByRole("button", { name: /try again|retry/i })).toHaveCount(0);
      await view(page, "People");
      await page.getByLabel("Find someone by username").fill(`${helper.username}x`.slice(-20));
      await page.getByRole("button", { name: "Find", exact: true }).click();
      await expect(page.getByLabel("Find someone by username")).toHaveAccessibleDescription(/.+/);
      await page.getByLabel("Find someone by username").fill(helper.username);
      await page.getByRole("button", { name: "Find", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText(helper.username);
      await dialog.getByRole("button", { name: /^Role/ }).click();
      await dialog.getByRole("button", { name: /^Moderator/ }).click();
      await expect(dialog).toHaveCount(0);
      const staff = page.getByRole("list", { name: "Staff" });
      const row = staff.getByRole("listitem").filter({ hasText: helper.username });
      await expect(row).toBeVisible();
      expect((await other.get("/api/moderation/reports")).status()).toBe(200);
      await row.getByRole("button", { name: helper.username }).click();
      await dialog.getByRole("button", { name: /^Role/ }).click();
      await dialog.getByRole("button", { name: /^Member/ }).click();
      // While it is open, what is behind it counts as gone.
      await expect(dialog).toHaveCount(0);
      await expect(row).toHaveCount(0);
      expect((await other.get("/api/moderation/reports")).status()).toBe(404);
      await other.dispose();
    },
  );
});

test(
  "settings list the people blocked, and unblock them with an undo",
  PHONE,
  async ({ page, playwright, baseURL }) => {
    const other = await someone(playwright, baseURL);
    const rude = await signUp(other, baseURL, "rude");
    const made = await post(other, baseURL, "/api/chat/rooms", { name: `Hall ${unique()}` }, 201);
    const room = ((await made.json()) as { id: string }).id;
    const sent = await post(
      other,
      baseURL,
      `/api/chat/rooms/${room}/messages`,
      { body: "hi" },
      201,
    );
    const account = ((await sent.json()) as { author: { id: string } }).author;
    await signUp(page.request, baseURL, "me");
    await page.goto("/dashboard/settings");
    await hydrated(page);
    await expect(page.getByText("Nobody is blocked")).toBeVisible();
    const headers = { Origin: new URL(baseURL ?? "").origin };
    const blocked = await page.request.put(`/api/chat/blocks/${account.id}`, {
      headers,
    });
    expect(blocked.status()).toBe(204);
    await page.reload();
    await hydrated(page);
    const unblock = page.getByRole("button", {
      name: `Unblock ${rude.username}`,
    });
    await unblock.click();
    await expect(page.getByText("Nobody is blocked")).toBeVisible();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(unblock).toBeVisible();
    await other.dispose();
  },
);

test.describe("while it loads", () => {
  test.use(asAdmin);

  /** Holds a path until released. */
  async function hold(page: Page, path: RegExp) {
    let release = () => {};
    const opened = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(path, async (route) => {
      await opened;
      await route.continue();
    });
    return () => release();
  }

  /** Where the first of each starts under its surface. Their heights are up to what they say. */
  const places = (page: Page, inside: string, names: string[]) =>
    page.getByRole("main").evaluate(
      (main, [inside, names]) =>
        names.flatMap((name) => {
          const surface = main.querySelector(inside)?.getBoundingClientRect();
          const box = main.querySelector(`${inside} [class*="${name}"]`)?.getBoundingClientRect();
          return surface && box ? [box.top - surface.top, box.left - surface.left] : [];
        }),
      [inside, names] as const,
    );

  const swapsInPlace = async (
    page: Page,
    inside: string,
    names: string[],
    release: () => void,
    start: () => Promise<void>,
  ) => {
    const skeleton = page.getByRole("main").locator("[skullet-loading]");
    await start();
    await expect(skeleton).toHaveCount(1);
    await expect(skeleton).toHaveCSS("opacity", "1");
    expect(await skeleton.evaluate((node) => node.textContent)).not.toMatch(/\d/);
    const before = await places(page, inside, names);
    expect(before).toHaveLength(names.length * 2);
    release();
    await expect(skeleton).toHaveCount(0);
    await page.waitForTimeout(500);
    for (const [edge, value] of (await places(page, inside, names)).entries())
      expect(Math.abs(value - before[edge]!), `${names} ${edge}`).toBeLessThanOrEqual(2);
  };

  test(
    "reports, a report, staff and the log show where they will be, and count nothing",
    PHONE,
    async ({ page, playwright, baseURL, isMobile }) => {
      test.setTimeout(90_000);
      const guest = await someone(playwright, baseURL);
      const owner = await someone(playwright, baseURL);
      const { name } = await reported(guest, owner, baseURL);
      const main = page.getByRole("main");
      const row = main.getByRole("listitem").filter({ hasText: name });
      const queue = await hold(page, /\/api\/moderation\/reports(\?|$)/);
      await swapsInPlace(page, '[class*="_queue"]', ["_cardHead", "_cardBody"], queue, async () => {
        await openModeration(page);
        await expect(main.getByText(/^reports?$/)).toHaveCount(0);
      });
      // On a phone a title of any length may wrap, and moves what is under it.
      const one = await hold(page, /\/api\/moderation\/reports\/\d+$/);
      await swapsInPlace(
        page,
        '[class*="_caseInner"]',
        isMobile ? ["_whoName"] : ["_whoName", "_scene"],
        one,
        () => row.getByRole("button", { name: /^Open report/ }).click(),
      );
      const staff = await hold(page, /\/api\/moderation\/staff/);
      await swapsInPlace(page, '[class*="_subtitle"] + div', ["_open", "_name"], staff, () =>
        view(page, "People"),
      );
      const log = await hold(page, /\/api\/moderation\/audit/);
      const skeleton = main.locator("[skullet-loading]");
      await view(page, "Log");
      await expect(skeleton).toHaveCSS("opacity", "1");
      const top = async (selector: string) => (await main.locator(selector).first().boundingBox())!;
      const before = await top('[class*="_logTitle"]');
      log();
      await expect(skeleton).toHaveCount(0);
      await page.waitForTimeout(500);
      const after = await top('ol [class*="_title"]');
      expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(2);
    },
  );

  test("a queue that fails says so, and counts nothing", async ({ page }) => {
    await page.route(/\/api\/moderation\/reports(\?|$)/, (route) =>
      route.fulfill({ status: 503, body: "Unavailable" }),
    );
    await openModeration(page);
    const main = page.getByRole("main");
    await expect(main.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(main.getByText(/^reports?$/)).toHaveCount(0);
    await expect(main.locator("[skullet-loading]")).toHaveCount(0);
    await expect(main).not.toContainText("Filler");
  });

  test("blocked people fill the row they end up with", async ({ page, baseURL }) => {
    const release = await hold(page, /\/api\/chat\/blocks$/);
    await page.context().clearCookies();
    await signUp(page.request, baseURL, "loadblk");
    const group = page.getByRole("region", { name: "Blocked people" });
    await page.goto("/dashboard/settings");
    await hydrated(page);
    const skeleton = group.locator("[skullet-loading]");
    await expect(skeleton).toHaveCSS("opacity", "1");
    const before = await group.boundingBox();
    release();
    await expect(group.getByText("Nobody is blocked")).toBeVisible();
    await expect(skeleton).toHaveCount(0);
    await page.waitForTimeout(500);
    expect((await group.boundingBox())?.height).toBe(before?.height);
  });

  test("what is empty sits in the middle of its container", PHONE, async ({ page, isMobile }) => {
    await page.route(/\/api\/moderation\/reports(\?|$)/, (route) =>
      route.fulfill({ json: { reports: [], has_more: false } }),
    );
    await page.route(/\/api\/moderation\/audit/, (route) =>
      route.fulfill({ json: { entries: [], has_more: false } }),
    );
    await page.route(/\/api\/chat\/blocks$/, (route) => route.fulfill({ json: { people: [] } }));
    /** How far the middle of what its parts span is from the middle of what holds them. */
    const off = (holder: string, parts: string[]) =>
      page.getByRole("main").evaluate(
        (main, [holder, parts]) => {
          const box = main.querySelector(holder)!.getBoundingClientRect();
          const all = parts.map((part) => {
            const range = document.createRange();
            range.selectNodeContents(main.querySelector(part)!);
            return range.getBoundingClientRect();
          });
          const middle = (low: number, high: number) => (low + high) / 2;
          return [
            middle(Math.min(...all.map((r) => r.left)), Math.max(...all.map((r) => r.right))) -
              middle(box.left, box.right),
            middle(Math.min(...all.map((r) => r.top)), Math.max(...all.map((r) => r.bottom))) -
              middle(box.top, box.bottom),
          ].map(Math.abs);
        },
        [holder, parts] as const,
      );
    const centered = async (holder: string, parts: string[]) => {
      for (const distance of await off(holder, parts))
        expect(distance, holder).toBeLessThanOrEqual(6);
    };
    await openModeration(page);
    const main = page.getByRole("main");
    await expect(main.getByText("No open reports.")).toBeVisible();
    await page.waitForTimeout(400);
    await centered('[class*="_queue"]', ['[class*="_clear"]']);
    if (!isMobile)
      await centered('[class*="_caseload"]', [
        '[class*="_caseloadCount"]',
        '[class*="_caseloadCount"] + p',
      ]);
    await view(page, "Closed");
    await expect(main.getByText("No closed reports.")).toBeVisible();
    await page.waitForTimeout(400);
    await centered('[class*="_queue"]', ['[class*="_clear"]']);
    await view(page, "Log");
    await expect(main.getByText("Nothing has been done yet.")).toBeVisible();
    await page.waitForTimeout(400);
    await centered('[class*="_surface"]', ['[class*="_nothing"]']);
    await page.goto("/dashboard/settings");
    await expect(main.getByText("Nobody is blocked")).toBeVisible();
    await page.waitForTimeout(400);
    const blocked = 'section:has([class*="_empty"])';
    await centered(`${blocked} > div`, [`${blocked} [class*="_empty"]`]);
  });
});
