import type { APIRequestContext, Browser, Locator, Page } from "@playwright/test";
import { expect, hydrated, PHONE, signUp, test } from "./fixtures";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function openChat(page: Page) {
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("tab", { name: "Chat" }).click();
  return page.getByRole("tabpanel", { name: "Chat" });
}

async function enterRoom(page: Page, panel: Locator, name: string) {
  await panel.getByRole("button", { name: /room/i }).first().click();
  const search = page.getByRole("dialog", { name: "Rooms" });
  await search.getByRole("combobox", { name: "Search rooms" }).fill(name);
  await search.getByRole("option", { name }).click();
  await expect(panel.getByRole("heading", { name })).toBeVisible();
}

/** Makes a room as the request's account, through the web route. */
async function makeRoom(request: APIRequestContext, baseURL: string | undefined, name: string) {
  const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
  const response = await request.post("/api/chat/rooms", {
    data: { name },
    headers: { Origin: origin },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function say(panel: Locator, room: string, text: string) {
  const box = panel.getByRole("combobox", { name: `Message ${room}` });
  await box.click();
  await box.pressSequentially(text);
  await box.press("Enter");
  await expect(panel.getByRole("listitem").filter({ hasText: text })).toBeVisible();
}

/** Opens a message's menu and picks from it. */
async function pick(page: Page, message: Locator, item: string | RegExp) {
  await message.hover();
  await message.getByRole("button", { name: /^More about/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

async function roomMenu(page: Page, panel: Locator, item: string) {
  await panel.getByRole("button", { name: /^Room options/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** Two people in one public room, each on their own page. */
async function together(page: Page, browser: Browser, baseURL: string | undefined) {
  const name = `Hall ${unique()}`;
  const owner = await signUp(page.request, baseURL, "owner");
  await makeRoom(page.request, baseURL, name);
  const panel = await openChat(page);
  await enterRoom(page, panel, name);
  const context = await browser.newContext({ baseURL });
  const guestPage = await context.newPage();
  const guest = await signUp(guestPage.request, baseURL, "guest");
  const guestPanel = await openChat(guestPage);
  await enterRoom(guestPage, guestPanel, name);
  return { name, owner, panel, context, guest, guestPage, guestPanel };
}

test(
  "an owner deletes a message, times someone out, undoes it, bans them and reads the log",
  PHONE,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    const { name, panel, context, guest, guestPanel } = await together(page, browser, baseURL);
    const box = guestPanel.getByRole("combobox", { name: `Message ${name}` });
    await say(guestPanel, name, "buy my signals");
    await say(guestPanel, name, "and again");
    const spam = panel.getByRole("listitem").filter({ hasText: "buy my signals" });
    await pick(page, spam, "Delete message");
    const confirm = page.getByRole("dialog");
    await expect(confirm).toContainText("can't be undone");
    await confirm.getByLabel("Reason (optional)").fill("advertising");
    await confirm.getByRole("button", { name: "Delete message" }).click();
    await expect(spam).toHaveCount(0);
    await expect(
      guestPanel.getByRole("listitem").filter({ hasText: "buy my signals" }),
    ).toHaveCount(0);

    const other = panel.getByRole("listitem").filter({ hasText: "and again" });
    const moderate = async (action: string) => {
      await pick(page, other, `Moderate ${guest.username}`);
      const person = page.getByRole("dialog", { name: guest.username });
      await person.getByRole("button", { name: action }).click();
      await page.getByRole("dialog").getByRole("button", { name: action }).last().click();
    };
    await moderate("Time out");
    await expect(guestPanel.getByText(/You're timed out here until/)).toBeVisible();
    await expect(box).toBeDisabled();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(guestPanel.getByText(/You're timed out here until/)).toHaveCount(0);
    await expect(box).toBeEnabled();

    await moderate("Ban from room");
    await expect(guestPanel.getByRole("button", { name: "Choose another room" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await roomMenu(page, panel, "Moderation log");
    const log = page.getByRole("dialog", { name: "Moderation log" });
    await expect(log.getByText(/ banned /)).toBeVisible();
    await expect(log.getByText(/ timed out /)).toBeVisible();
    await expect(log.getByText("advertising")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel.getByRole("button", { name: /^Room options/ })).toBeFocused();
    await context.close();
  },
);

test(
  "blocking folds someone's messages away, with a way to show one, and an undo",
  PHONE,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    const { name, panel, context, guest, guestPanel } = await together(page, browser, baseURL);
    await say(guestPanel, name, "something rude");
    const rude = panel.getByRole("listitem").filter({ hasText: "something rude" });
    await pick(page, rude, `Block ${guest.username}`);
    await expect(rude).toHaveCount(0);
    const folded = panel.getByRole("listitem").filter({ hasText: "someone you blocked" });
    await expect(folded).toHaveCount(1);
    // A message that arrives later comes folded too.
    const box = guestPanel.getByRole("combobox", { name: `Message ${name}` });
    await box.click();
    await box.pressSequentially("ruder still");
    await box.press("Enter");
    await expect(folded).toHaveCount(2);
    await folded.first().getByRole("button", { name: "Show" }).click();
    await expect(rude).toBeVisible();
    await expect(panel.getByText("ruder still")).toHaveCount(0);
    await pick(page, rude, `Unblock ${guest.username}`);
    await expect(panel.getByRole("listitem").filter({ hasText: "ruder still" })).toBeVisible();
    // They see nothing of it.
    await expect(guestPanel.getByText("blocked")).toHaveCount(0);
    await context.close();
  },
);

test(
  "a reported message is marked for who moderates the room, live, and for nobody else",
  PHONE,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    const { name, panel, context, guest, guestPage, guestPanel } = await together(
      page,
      browser,
      baseURL,
    );
    const third = await browser.newContext({ baseURL });
    const thirdPage = await third.newPage();
    await signUp(thirdPage.request, baseURL, "third");
    const thirdPanel = await openChat(thirdPage);
    await enterRoom(thirdPage, thirdPanel, name);
    await say(thirdPanel, name, "free money here");
    const seen = guestPanel.getByRole("listitem").filter({ hasText: "free money here" });
    await pick(guestPage, seen, "Report message");
    const form = guestPage.getByRole("dialog");
    await expect(form).toContainText("nobody who runs the room, is told it was you");
    await form.getByRole("combobox", { name: "What's wrong" }).click();
    await guestPage.getByRole("option", { name: "Scam or fraud" }).click();
    await form.getByRole("button", { name: "Send report" }).click();
    await expect(guestPage.getByText("Report sent")).toBeVisible();
    const marked = panel.getByRole("listitem").filter({ hasText: "free money here" });
    await expect(marked.getByText("Reported")).toBeVisible();
    await expect(guestPanel.getByText("Reported", { exact: true })).toHaveCount(0);
    await expect(thirdPanel.getByText("Reported", { exact: true })).toHaveCount(0);
    await roomMenu(page, panel, "Reported messages");
    const reports = page.getByRole("dialog", { name: "Reported messages" });
    await expect(reports.getByText("Scam or fraud")).toBeVisible();
    await expect(reports.getByText("free money here")).toBeVisible();
    await expect(reports.getByText(guest.username)).toHaveCount(0);
    await reports.getByRole("button", { name: "Delete message" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete message" }).last().click();
    await expect(marked).toHaveCount(0);
    await third.close();
    await context.close();
  },
);

test(
  "leaving can be undone, and an owner chooses first what becomes of the room",
  PHONE,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    const { name, panel, context, guest, guestPage, guestPanel } = await together(
      page,
      browser,
      baseURL,
    );
    await say(guestPanel, name, "hello there");
    const leave = async () => {
      await roomMenu(guestPage, guestPanel, "Leave room");
      const dialog = guestPage.getByRole("dialog", { name: `Leave ${name}?` });
      await dialog.getByRole("button", { name: "Leave room" }).click();
      await expect(guestPanel.getByRole("heading", { name: "No room joined" })).toBeVisible();
    };
    await leave();
    // It waits among the rooms left, and choosing it comes back.
    await guestPanel.getByRole("button", { name: "Choose a room" }).click();
    const search = guestPage.getByRole("dialog", { name: "Rooms" });
    await search.getByRole("combobox", { name: "Search rooms" }).fill(name);
    await expect(search.getByText("Rooms you left")).toBeVisible();
    await search.getByRole("option", { name }).click();
    await expect(guestPanel.getByRole("listitem").filter({ hasText: "hello there" })).toBeVisible();

    await roomMenu(page, panel, "Leave room");
    const owns = page.getByRole("dialog", { name: "You own this room" });
    await expect(owns.getByRole("button", { name: "Delete the room" })).toBeVisible();
    await page.keyboard.press("Escape");
    await pick(
      page,
      panel.getByRole("listitem").filter({ hasText: "hello there" }),
      `Moderate ${guest.username}`,
    );
    const person = page.getByRole("dialog", { name: guest.username });
    await person.getByRole("button", { name: "Give them the room" }).click();
    const give = page.getByRole("dialog", { name: `Give ${guest.username} the room?` });
    await give.getByRole("button", { name: "Give them the room" }).click();
    // Both learn of it without reloading: the new owner can delete it, the old one only leave.
    await guestPanel.getByRole("button", { name: /^Room options/ }).click();
    await expect(guestPage.getByRole("menuitem", { name: "Delete room" })).toBeVisible();
    await guestPage.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await panel.getByRole("button", { name: /^Room options/ }).click();
    await expect(page.getByRole("menuitem", { name: "Leave room" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Delete room" })).toHaveCount(0);
    await context.close();
  },
);

test("the room's controls fit the narrowest tool panel and work by keyboard", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1180, height: 800 });
  const name = `Hall ${unique()}`;
  await signUp(page.request, baseURL, "owner");
  await makeRoom(page.request, baseURL, name);
  const panel = await openChat(page);
  await enterRoom(page, panel, name);
  const menu = panel.getByRole("button", { name: /^Room options/ });
  const box = await menu.boundingBox();
  const frame = await panel.boundingBox();
  if (!box || !frame) throw new Error("The panel is not laid out");
  expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
  await menu.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  const people = page.getByRole("dialog", { name: "People" });
  await expect(people.getByText("Owner")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
});
