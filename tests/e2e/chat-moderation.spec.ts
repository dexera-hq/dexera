import type { APIRequestContext, Browser, Locator, Page } from "@playwright/test";
import { expect, hydrated, PHONE, signUp, test } from "./fixtures";

/** Longer than a hold button asks for. */
const HOLD_MS = 1_500;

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
    // The owner acts once both messages are on their own screen. One arriving after the pointer
    // rests on another shifts the list under it, and the toolbar follows to the message now there.
    await expect(panel.getByRole("listitem").filter({ hasText: "and again" })).toBeVisible();
    const spam = panel.getByRole("listitem").filter({ hasText: "buy my signals" });
    await pick(page, spam, "Delete message");
    const confirm = page.getByRole("dialog");
    await expect(confirm).toContainText("can't be undone");
    await expect(confirm.getByRole("textbox")).toHaveCount(0);
    await confirm.getByRole("button", { name: "Delete message" }).click();
    await expect(spam).toHaveCount(0);
    await expect(
      guestPanel.getByRole("listitem").filter({ hasText: "buy my signals" }),
    ).toHaveCount(0);

    const other = panel.getByRole("listitem").filter({ hasText: "and again" });
    const card = page.getByRole("dialog");
    const dial = card.getByRole("slider", { name: "Standing" });
    const standing = card.getByRole("button", { name: /^Time out, remove or ban/ });
    await pick(page, other, `Moderate ${guest.username}`);
    await standing.click();
    // A step goes back to the one before, and focus is in the one that came.
    await card.getByRole("button", { name: "Back" }).click();
    await expect(dial).toHaveCount(0);
    await standing.click();
    await dial.focus();
    await expect(dial).toHaveAttribute("aria-valuetext", "Taking part");
    await dial.press("ArrowRight");
    await expect(card.getByRole("button", { name: "Time out for 5 minutes" })).toBeVisible();
    // Moving back asks for nothing.
    await dial.press("ArrowLeft");
    await expect(card.getByRole("button", { name: "Time out for 5 minutes" })).toHaveCount(0);
    await dial.press("ArrowRight");
    await card.getByRole("button", { name: "Time out for 5 minutes" }).click();
    await expect(guestPanel.getByText(/You're timed out here until/)).toBeVisible();
    await expect(box).toBeDisabled();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(guestPanel.getByText(/You're timed out here until/)).toHaveCount(0);
    await expect(box).toBeEnabled();

    await pick(page, other, `Moderate ${guest.username}`);
    await standing.click();
    await dial.focus();
    await dial.press("End");
    await card.getByLabel("Reason (optional)").fill("advertising");
    const ban = card.getByRole("button", { name: "Hold to ban from room" });
    // A tap is not enough.
    await ban.click();
    await expect(ban).toBeVisible();
    await expect(guestPanel.getByRole("button", { name: "Choose another room" })).toHaveCount(0);
    // A hold long enough counts even when the page is too busy to draw the end of it: here the
    // owner's page stalls from just after the press until after the release.
    await ban.evaluate(
      (button, stall) =>
        button.addEventListener(
          "pointerdown",
          () =>
            setTimeout(() => {
              const end = performance.now() + stall;
              while (performance.now() < end) {}
            }, 50),
          { once: true },
        ),
      HOLD_MS + 200,
    );
    await ban.click({ delay: HOLD_MS });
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
    await expect(form.getByRole("figure")).toContainText("free money here");
    await form.getByRole("button", { name: "Spam" }).click();
    await form.getByLabel("Anything to add (optional)").fill("second time today");
    // Changing one's mind keeps what was typed.
    await form.getByRole("button", { name: "Back" }).click();
    await form.getByRole("button", { name: "Scam or fraud" }).click();
    await expect(form).toContainText("Only Dexera staff can see who reported it");
    await expect(form.getByLabel("Anything to add (optional)")).toHaveValue("second time today");
    await form.getByRole("button", { name: "Send report" }).click();
    await expect(form.getByRole("heading", { name: "Report sent" })).toBeVisible();
    await expect(form.getByRole("button", { name: "Back" })).toHaveCount(0);
    await form.getByRole("button", { name: "Done", exact: true }).click();
    const marked = panel.getByRole("listitem").filter({ hasText: "free money here" });
    await expect(marked.getByText("Reported")).toBeVisible();
    await expect(guestPanel.getByText("Reported", { exact: true })).toHaveCount(0);
    await expect(thirdPanel.getByText("Reported", { exact: true })).toHaveCount(0);
    await panel.getByRole("button", { name: "Review 1 reported message" }).click();
    const reports = page.getByRole("dialog", { name: "Reported messages" });
    await expect(reports.getByText("Scam or fraud")).toBeVisible();
    await expect(reports.getByText("free money here")).toBeVisible();
    await expect(reports.getByText(guest.username)).toHaveCount(0);
    await reports.getByRole("button", { name: "Delete message" }).click();
    await reports.getByRole("button", { name: "Delete for everyone" }).click();
    await expect(reports.getByText("Deleted", { exact: true }).last()).toBeVisible();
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
    const owns = page.getByRole("dialog");
    await owns.getByRole("button", { name: "Delete room", exact: true }).click();
    await expect(owns.getByRole("button", { name: "Hold to delete room" })).toBeVisible();
    await owns.getByRole("button", { name: "Back" }).click();
    await owns.getByRole("button", { name: "Transfer ownership" }).click();
    await owns.getByRole("button", { name: guest.username }).click();
    await owns
      .getByRole("button", { name: "Hold to transfer and leave" })
      .click({ delay: HOLD_MS });
    await expect(panel.getByRole("heading", { name: "No room joined" })).toBeVisible();
    // The new owner learns of it without reloading.
    await guestPanel.getByRole("button", { name: /^Room options/ }).click();
    await expect(guestPage.getByRole("menuitem", { name: "Delete room" })).toBeVisible();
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
  await expect(people.getByText("Owner", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
});

test(
  "an owner makes someone a moderator and takes it back, a press each",
  PHONE,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    const { name, panel, context, guest, guestPage, guestPanel } = await together(
      page,
      browser,
      baseURL,
    );
    await say(guestPanel, name, "hello there");
    const dialog = page.getByRole("dialog");
    const change = async (action: string) => {
      await panel.getByRole("button", { name: `About ${guest.username}`, exact: true }).click();
      await dialog.getByRole("button", { name: action, exact: true }).click();
      await expect(dialog).toHaveCount(0);
    };
    const reports = guestPage.getByRole("menuitem", { name: "Reported messages" });
    await change("Make moderator");
    await guestPanel.getByRole("button", { name: /^Room options/ }).click();
    await expect(reports).toBeVisible();
    await guestPage.keyboard.press("Escape");
    await change("Remove as moderator");
    await guestPanel.getByRole("button", { name: /^Room options/ }).click();
    await expect(reports).toHaveCount(0);
    await context.close();
  },
);
