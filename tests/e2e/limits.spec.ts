import type { Page, Route } from "@playwright/test";
import { expect, fitsViewport, hydrated, latestCode, PHONE, signUp, test } from "./fixtures";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** What the API answers past a limit. */
const refusal = (seconds: number, message = "You're going a little fast.") => ({
  status: 429,
  headers: { "Retry-After": String(seconds) },
  json: { error: { code: "rate_limited", message, retry_after_seconds: seconds } },
});

/** Refuses the first `times` requests to `url` made with `method`; the rest reach the API. */
async function refuse(page: Page, url: RegExp, method: string, seconds: number, times = 1) {
  const state = { refused: 0 };
  await page.route(url, async (route: Route) => {
    if (route.request().method() !== method || state.refused >= times) return route.fallback();
    state.refused += 1;
    return route.fulfill(refusal(seconds));
  });
  return state;
}

/** A post from the page itself, so it carries the session and the origin. */
const post = (page: Page, path: string, body: unknown) =>
  page.evaluate(
    async ([to, data]) => {
      const response = await fetch(to as string, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      return { status: response.status, body: await response.json() };
    },
    [path, body],
  );

/** A new account in a room of its own, in the terminal's Chat tab. */
async function inRoom(page: Page, baseURL: string | undefined) {
  await signUp(page.request, baseURL, "limits");
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("tab", { name: "Chat" }).click();
  const panel = page.getByRole("tabpanel", { name: "Chat" });
  const name = `Limits ${unique()}`;
  const created = await post(page, "/api/chat/rooms", { name });
  expect(created.status).toBe(201);
  await panel.getByRole("button", { name: /room/i }).first().click();
  const search = page.getByRole("dialog", { name: "Rooms" });
  await search.getByRole("combobox", { name: "Search rooms" }).fill(name);
  await search.getByRole("option", { name }).click();
  const box = panel.getByRole("combobox", { name: `Message ${name}` });
  await expect(box).toBeEnabled();
  return { panel, box, messages: `/api/chat/rooms/${created.body.id}/messages` };
}

test(
  "a message past the limit stays in the box, counts down and can be sent when it ends",
  PHONE,
  async ({ page, baseURL }) => {
    const { panel, box, messages } = await inRoom(page, baseURL);
    const state = await refuse(page, /\/messages$/, "POST", 4);
    await box.click();
    await box.pressSequentially("Do not lose this");
    await box.press("Enter");
    const notice = panel.locator("[data-cooldown]");
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(/Try again in \d second/);
    // Said once for assistive technology: what ticks is hidden from it.
    await expect(notice.locator("[aria-hidden='true']", { hasText: "Try again" })).toHaveCount(1);
    await expect(box).toContainText("Do not lose this");
    await expect(box).toBeEnabled();
    const send = panel.getByRole("button", { name: /send/i });
    await expect(send).toHaveAttribute("aria-disabled", "true");
    // Writing on works, and sending waits without asking the API again.
    await box.press("End");
    await box.pressSequentially(" please");
    await box.press("Enter");
    expect(state.refused).toBe(1);
    expect(await fitsViewport(page)).toBe(true);
    await expect(notice).toBeHidden({ timeout: 8_000 });
    await expect(panel.getByRole("status").getByText("You can try again now.")).toBeAttached();
    await expect(send).toHaveAttribute("aria-disabled", "false");
    const stored = page.waitForResponse(
      (response) => response.url().endsWith(messages) && response.status() === 201,
    );
    await box.press("Enter");
    await stored;
    await expect(panel.getByText("Do not lose this please")).toBeVisible();
  },
);

test("a run of reaction toggles is sent as one, and a refused one goes back", async ({
  page,
  baseURL,
}) => {
  const { panel, box } = await inRoom(page, baseURL);
  await box.click();
  await box.pressSequentially("React to me");
  await box.press("Enter");
  const message = panel.getByRole("listitem").filter({ hasText: "React to me" }).first();
  await message.hover();
  await message.getByRole("button", { name: "Add reaction" }).click();
  await page.getByRole("button", { name: "Fire", exact: true }).click();
  const chip = message.getByRole("button", { name: "Fire, 1 reaction, including yours" });
  await expect(chip).toBeVisible();
  // The picker takes a moment to leave, and a click meanwhile only dismisses it.
  const gone = () => page.waitForTimeout(600);
  await gone();
  let sent = 0;
  const rocket = page.getByRole("button", { name: "Rocket", exact: true });
  await page.route(/\/reactions\/rocket/, async (route) => {
    sent += 1;
    await new Promise((done) => setTimeout(done, 5_000));
    await route.fallback();
  });
  const saved = page.waitForResponse((response) => response.url().endsWith("/reactions/rocket"));
  // Another kind, picked three times while the first is still being saved.
  for (let index = 0; index < 3; index += 1) {
    await message.hover();
    await message.getByRole("button", { name: "Add reaction" }).click();
    await rocket.click();
    await expect(rocket).toHaveCount(0);
    await gone();
  }
  const launched = message.getByRole("button", { name: "Rocket, 1 reaction, including yours" });
  await expect(launched).toBeVisible();
  await saved;
  await page.waitForTimeout(600);
  expect(sent).toBe(1);
  await expect(launched).toBeVisible();

  await refuse(page, /\/reactions\//, "DELETE", 30);
  await chip.click();
  await expect(panel.locator("[data-cooldown]")).toContainText("You're going a little fast.");
  // Back as it was, and the composer is not held up by it.
  await expect(chip).toBeVisible();
  await box.click();
  await box.pressSequentially("Still talking");
  await box.press("Enter");
  await expect(panel.getByText("Still talking")).toBeVisible();
});

test(
  "a form past a limit keeps its fields and turns its button back on",
  PHONE,
  async ({ page, baseURL }) => {
    const { panel } = await inRoom(page, baseURL);
    const name = `Kept ${unique()}`;
    await panel.getByRole("button", { name: /room/i }).first().click();
    await page
      .getByRole("dialog", { name: "Rooms" })
      .getByRole("button", { name: "Create room" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Create a room" });
    await refuse(page, /\/api\/chat\/rooms$/, "POST", 3);
    const field = dialog.getByRole("textbox", { name: "Room name" });
    await field.fill(name);
    const submit = dialog.getByRole("button", { name: "Create room" });
    await submit.click();
    await expect(dialog.locator("[data-cooldown]")).toContainText(/Try again in/);
    await expect(field).toHaveValue(name);
    await expect(submit).toBeDisabled();
    await expect(submit).toBeEnabled({ timeout: 8_000 });
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(panel.getByRole("heading", { name })).toBeVisible();
  },
);

test("a star past a limit goes back with a reason, and works once it ends", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "star");
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  // Longer than is waited out in silence.
  await refuse(page, /\/api\/watchlists$/, "PUT", 11);
  const add = page.getByRole("button", { name: "Add market to Favorites", exact: true });
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.getByText(/Try again in 11 seconds/).filter({ visible: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Reload/ })).toHaveCount(0);
  await expect(add).toBeVisible();
  await expect(page.getByText(/Try again in 11 seconds/)).toHaveCount(0, { timeout: 15_000 });
  await add.click();
  await expect(
    page.getByRole("button", { name: "Remove market from Favorites", exact: true }),
  ).toBeVisible();
});

test("a short limit on something repeatable is waited out unseen", async ({ page, baseURL }) => {
  await signUp(page.request, baseURL, "quiet");
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  const state = await refuse(page, /\/api\/watchlists$/, "PUT", 1);
  const add = page.getByRole("button", { name: "Add market to Favorites", exact: true });
  await expect(add).toBeEnabled();
  await add.click();
  const remove = page.getByRole("button", { name: "Remove market from Favorites", exact: true });
  await expect(remove).toBeVisible();
  await page.waitForResponse(
    (response) => response.url().endsWith("/api/watchlists") && response.status() === 200,
  );
  expect(state.refused).toBe(1);
  await expect(remove).toBeVisible();
});

test("the assistant keeps the question and offers it again when the limit ends", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "asker");
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  const panel = page.getByRole("tabpanel", { name: "Era" });
  await refuse(page, /\/api\/assistant$/, "POST", 3);
  const box = panel.getByRole("textbox").first();
  await box.click();
  await box.pressSequentially("What moved today?");
  await box.press("Enter");
  await expect(panel.locator("[data-cooldown]")).toContainText(/Try again in/);
  await expect(panel.getByText("What moved today?")).toBeVisible();
  const again = panel.getByRole("button", { name: "Try again" });
  await expect(again).toBeDisabled();
  await expect(again).toBeEnabled({ timeout: 8_000 });
  await again.click();
  await expect(panel.getByRole("button", { name: "Copy answer" })).toBeAttached({
    timeout: 30_000,
  });
});

test(
  "a refused sign-in code stays typed, and the message leaves when the limit ends",
  PHONE,
  async ({ page, baseURL }) => {
    const account = await signUp(page.request, baseURL, "code");
    await page.context().clearCookies();
    await page.goto("/login");
    await hydrated(page);
    await page.getByRole("button", { name: /continue with email|email code|use email/i }).click();
    await page.getByRole("textbox", { name: "Email" }).fill(account.email);
    const sent = (await latestCode(account.email)) !== "";
    expect(sent).toBe(true);
    await refuse(page, /\/api\/auth\/code$/, "POST", 4);
    await page.keyboard.press("Enter");
    await expect(page.getByText(/Try again in 4 seconds/).first()).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Email" })).toHaveValue(account.email);
    await expect(page.getByText(/Try again in 4 seconds/)).toHaveCount(0, { timeout: 8_000 });
  },
);

test("parallel messages cannot pass the limit together", async ({ page, baseURL }) => {
  const { messages } = await inRoom(page, baseURL);
  const answers = await page.evaluate(async (path) => {
    const all = await Promise.all(
      Array.from({ length: 45 }, (_, index) =>
        fetch(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: `Message ${index}` }),
        }),
      ),
    );
    return Promise.all(
      all.map(async (response) => ({
        status: response.status,
        wait: Number(response.headers.get("retry-after")),
        body: await response.json(),
      })),
    );
  }, messages);
  // A real D1 counts them in the statement that stores them.
  expect(answers.filter((answer) => answer.status === 201)).toHaveLength(30);
  for (const answer of answers.filter((item) => item.status === 429)) {
    expect(answer.body.error.code).toBe("rate_limited");
    expect(answer.wait).toBeGreaterThan(0);
    expect(answer.wait).toBeLessThanOrEqual(60);
  }
});

test("the same sentence a fourth time is refused, in the page's own words", async ({
  page,
  baseURL,
}) => {
  const { panel, box, messages } = await inRoom(page, baseURL);
  const body = "Join my group for free signals";
  for (let index = 0; index < 3; index += 1) {
    expect((await post(page, messages, { body })).status).toBe(201);
  }
  await box.click();
  await box.pressSequentially(body);
  await box.press("Enter");
  await expect(panel.getByText("You've already sent that a few times.")).toBeVisible();
  // Kept, and anything else can be sent.
  await expect(box).toContainText(body);
  await box.pressSequentially(" today");
  await box.press("Enter");
  await expect(panel.getByText(`${body} today`)).toBeVisible();
});

test("doing again what is already so writes nothing, and an edit reaches its replies", async ({
  page,
  baseURL,
}) => {
  const { messages } = await inRoom(page, baseURL);
  const call = (method: string, path: string, data?: unknown) =>
    page.evaluate(
      async ([verb, to, json]) => {
        const response = await fetch(to as string, {
          method: verb as string,
          ...(json
            ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) }
            : {}),
        });
        return response.status === 204 ? null : response.json();
      },
      [method, path, data],
    );
  const first = await call("POST", messages, { body: "The question" });
  const path = `${messages}/${first.id}`;
  for (const text of ["One answer", "Two answers"]) {
    await call("POST", messages, { body: text, reply_to: first.id });
  }
  expect((await call("PATCH", path, { body: "The question" })).revision).toBe(first.revision);
  const fire = `${path}/reactions/fire`;
  expect((await call("DELETE", fire)).revision).toBe(first.revision);
  const on = await call("PUT", fire);
  expect(on.revision).toBeGreaterThan(first.revision);
  expect((await call("PUT", fire)).revision).toBe(on.revision);
  const edited = await call("PATCH", path, { body: "The better question" });
  expect(edited.revision).toBeGreaterThan(on.revision);
  const page_ = await call("GET", messages);
  const replies = page_.messages.filter((item: { reply?: unknown }) => item.reply);
  expect(replies.map((item: { revision: number }) => item.revision)).toEqual([
    edited.revision + 1,
    edited.revision + 2,
  ]);
  expect(replies[0].reply.excerpt).toBe("The better question");
});
