import type { Locator, Page } from "@playwright/test";
import { expect, hydrated, PHONE, signUp, test } from "./fixtures";

/** The composer's text as it is sent: the field draws a mention's symbol, spaces and hyphens as
 *  stand-ins of the same length (mention-input), which this spells back. */
const FIELD: Record<string, string> = {
  "\u2b1a": "@",
  "\u2b60": "#",
  "\u2b62": "$",
  "\u2011": "-",
  "\u00a0": " ",
  "\u2002": " ",
};
const expectDraft = (box: Locator, text: string) =>
  expect
    .poll(async () =>
      (await box.inputValue()).replace(
        /[\u2b1a\u2b60\u2b62\u2011\u00a0\u2002]/g,
        (c) => FIELD[c] ?? c,
      ),
    )
    .toBe(text);

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Opens the terminal's Chat tab, before any room is joined. */
async function openChat(page: Page) {
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("tab", { name: "Chat" }).click();
  return page.getByRole("tabpanel", { name: "Chat" });
}

/** Opens a room by name from the room search. */
async function enterRoom(page: Page, panel: Locator, name: string) {
  await panel.getByRole("button", { name: /room/i }).first().click();
  const search = page.getByRole("dialog", { name: "Rooms" });
  await search.getByRole("combobox", { name: "Search rooms" }).fill(name);
  await search.getByRole("option", { name }).click();
  await expect(panel.getByRole("heading", { name })).toBeVisible();
}

/** The toolbar a message shows while hovered. */
async function toolbarOf(message: Locator) {
  await message.hover();
  const toolbar = message.getByRole("toolbar");
  await expect(toolbar).toBeVisible();
  return toolbar;
}

test(
  "people react, reply, mention, edit and delete from a message's toolbar and see each other typing",
  PHONE,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    const room = `Floor ${unique()}`;
    const host = await signUp(page.request, baseURL, "host");
    const hostPanel = await openChat(page);
    // With no room joined, the panel says so and the room switcher is the way in.
    await expect(hostPanel.getByRole("heading", { name: "No room joined" })).toBeVisible();
    await expect(hostPanel.getByText("Join a public room, or create your own.")).toBeVisible();
    await expect(hostPanel.getByRole("button", { name: "Browse rooms" })).toHaveCount(0);
    // It sits in the middle of the panel, across and down.
    const box = await hostPanel.boundingBox();
    const empty = await hostPanel.getByRole("heading", { name: "No room joined" }).boundingBox();
    if (!box || !empty) throw new Error("The chat panel is not laid out");
    expect(Math.abs(empty.x + empty.width / 2 - (box.x + box.width / 2))).toBeLessThan(8);
    expect(Math.abs(empty.y + empty.height / 2 - (box.y + box.height / 2))).toBeLessThan(
      box.height / 6,
    );
    await page.screenshot({ path: ".artifacts/chat-actions/empty-centered.png" });
    const created = await page.evaluate(async (name) => {
      const response = await fetch("/api/chat/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      return response.status;
    }, room);
    expect(created).toBe(201);
    await enterRoom(page, hostPanel, room);
    const hostBox = hostPanel.getByRole("combobox", { name: `Message ${room}` });
    await hostBox.click();
    await hostBox.pressSequentially("Market opens soon");
    await hostBox.press("Enter");
    const posted = hostPanel.getByRole("listitem").filter({ hasText: "Market opens soon" });
    await expect(posted).toBeVisible();
    // A lone message rests on the bottom of the log, just over the composer, not at its top.
    const log = await hostPanel.getByLabel(`Messages in ${room}`).boundingBox();
    const lone = await posted.boundingBox();
    if (!log || !lone) throw new Error("The conversation is not laid out");
    expect(log.y + log.height - (lone.y + lone.height)).toBeLessThan(24);
    expect(lone.y - log.y).toBeGreaterThan(log.height / 2);
    // The same message on each screen, by its id, whatever its text becomes.
    const messageId = await posted.getAttribute("id");
    const hostMessage = hostPanel.locator(`#${messageId}`);

    const other = await browser.newContext({ baseURL });
    const guestPage = await other.newPage();
    const guest = await signUp(guestPage.request, baseURL, "guest");
    const guestPanel = await openChat(guestPage);
    await enterRoom(guestPage, guestPanel, room);
    const seen = guestPanel.locator(`#${messageId}`);
    await expect(seen).toContainText("Market opens soon");

    // Someone else's message offers reacting, replying, mentioning and copying, not editing.
    const theirs = await toolbarOf(seen);
    for (const name of ["Add reaction", "Reply", `Mention ${host.username}`, "Copy text"]) {
      await expect(theirs.getByRole("button", { name })).toBeVisible();
    }
    await expect(theirs.getByRole("button", { name: "Edit" })).toHaveCount(0);
    await expect(theirs.getByRole("button", { name: "Delete" })).toHaveCount(0);

    // The guest types: the host sees it at the top left of their composer.
    const guestBox = guestPanel.getByRole("combobox", { name: `Message ${room}` });
    await guestBox.click();
    await guestBox.pressSequentially("thinking");
    await expect(hostPanel.getByText(`${guest.username} is typing`)).toBeVisible({
      timeout: 10_000,
    });
    await guestBox.fill("");

    // A reaction from the picker shows for both.
    await (await toolbarOf(seen)).getByRole("button", { name: "Add reaction" }).click();
    await guestPage.getByRole("button", { name: "Fire", exact: true }).click();
    await expect(
      seen.getByRole("button", { name: "Fire, 1 reaction, including yours" }),
    ).toBeVisible();
    await expect(hostMessage.getByRole("button", { name: "Fire, 1 reaction" })).toBeVisible();

    // Replying puts a bar over the composer; the reply shows what it answers.
    await (await toolbarOf(seen)).getByRole("button", { name: "Reply" }).click();
    await expect(guestPanel.getByText(`Replying to ${host.username}`)).toBeVisible();
    await guestBox.pressSequentially("count me in");
    await guestBox.press("Enter");
    const reply = hostPanel.getByRole("listitem").filter({ hasText: "count me in" });
    await expect(
      reply.getByRole("button", { name: /^Replying to @.*Market opens soon$/ }),
    ).toBeVisible();
    await expect(guestPanel.getByText(`Replying to ${host.username}`)).toHaveCount(0);

    // Typing @ suggests the people in the room with their pictures; choosing one mentions them.
    await guestBox.pressSequentially(`@${host.username.slice(0, 3)}`);
    const people = guestPage.getByRole("listbox", { name: "People" });
    await expect(people.getByRole("option", { name: new RegExp(host.username) })).toBeVisible();
    await guestBox.press("Enter");
    await expectDraft(guestBox, `@${host.username} `);
    await expect(people).toHaveCount(0);
    await guestBox.fill("");

    // Mentioning from the toolbar puts the author's name in the composer.
    await (await toolbarOf(seen)).getByRole("button", { name: `Mention ${host.username}` }).click();
    await expectDraft(guestBox, `@${host.username} `);
    await guestBox.fill("");

    // The host's own message offers editing, and beside the toolbar, deleting.
    const mine = await toolbarOf(hostMessage);
    for (const name of ["Add reaction", "Reply", "Edit", "Copy text"]) {
      await expect(mine.getByRole("button", { name })).toBeVisible();
    }
    await expect(hostMessage.getByRole("button", { name: "Delete", exact: true })).toBeVisible();
    // Editing turns the text into a full-width field in place, with how to leave it underneath.
    await mine.getByRole("button", { name: "Edit" }).click();
    const editor = hostMessage.getByRole("textbox", { name: "Message", exact: true });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue("Market opens soon");
    await expect(hostMessage.getByText(/Escape to\s*cancel/)).toBeVisible();
    await page.waitForTimeout(800);
    await page.screenshot({
      path: `.artifacts/chat-actions/editing-${test.info().project.name}.png`,
    });
    // An empty message can't be saved; Escape leaves the text as it was.
    await editor.fill("");
    await editor.press("Enter");
    await expect(
      hostMessage.getByText("A message can't be empty. Delete it instead."),
    ).toBeVisible();
    await editor.press("Escape");
    await expect(editor).toHaveCount(0);
    await expect(hostMessage).toContainText("Market opens soon");
    // A save the server refuses puts the text back and says why.
    const messageRoute = "**/api/chat/rooms/*/messages/*";
    await page.route(messageRoute, (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({
            status: 404,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                code: "unknown_message",
                message: "That message doesn't exist or was deleted.",
              },
            }),
          })
        : route.fallback(),
    );
    await (await toolbarOf(hostMessage)).getByRole("button", { name: "Edit" }).click();
    await editor.fill("Market never opens");
    await editor.press("Enter");
    await expect(
      hostMessage.getByText(
        "That message doesn't exist or was deleted. The last saved message is back.",
      ),
    ).toBeVisible();
    await expect(hostMessage).toContainText("Market opens soon");
    await page.unroute(messageRoute);
    // The up arrow in an empty composer edits the person's last message; Enter saves it.
    await hostBox.click();
    await hostBox.press("ArrowUp");
    await expect(editor).toBeFocused();
    await editor.fill("Market opens in five");
    await editor.press("Enter");
    await expect(editor).toHaveCount(0);
    await expect(seen).toContainText("Market opens in five");
    await expect(seen.getByText("(edited)")).toBeVisible();

    // Text longer than a message holds (the API's 1000 characters) is not sent: it stays in the
    // composer, with why, to be shortened.
    await hostBox.fill("x".repeat(1001));
    await hostBox.press("Enter");
    await expect(hostPanel.getByText("Keep it to 1000 characters.")).toBeVisible();
    await expect(hostBox).toHaveValue("x".repeat(1001));
    await hostBox.fill("");
    await hostPanel.getByRole("button", { name: "Dismiss" }).click();
    await expect(hostPanel.getByText("Keep it to 1000 characters.")).toHaveCount(0);

    // Deleting asks in place: the bin opens a confirm and a cancel; cancelling keeps the message.
    await toolbarOf(hostMessage);
    await hostMessage.getByRole("button", { name: "Delete", exact: true }).click();
    await hostMessage.getByRole("button", { name: "Cancel" }).click();
    await expect(hostMessage.getByRole("button", { name: "Delete for everyone" })).toHaveCount(0);
    await expect(hostMessage).toBeVisible();
    await hostMessage.getByRole("button", { name: "Delete", exact: true }).click();
    await page.waitForTimeout(800);
    await page.screenshot({
      path: `.artifacts/chat-actions/delete-message-${test.info().project.name}.png`,
    });
    await hostMessage.getByRole("button", { name: "Delete for everyone" }).click();
    await expect(hostMessage).toHaveCount(0);
    await expect(seen).toHaveCount(0);
    await expect(
      guestPanel
        .getByRole("listitem")
        .filter({ hasText: "count me in" })
        .getByText("The original message was deleted"),
    ).toBeVisible();
    await other.close();
  },
);

test("a reaction still being saved stays when someone else's arrives", async ({
  page,
  browser,
  baseURL,
}) => {
  const room = `Desk ${unique()}`;
  await signUp(page.request, baseURL, "saver");
  const panel = await openChat(page);
  const created = await page.request.post("/api/chat/rooms", {
    data: { name: room },
    headers: { Origin: new URL(baseURL ?? "").origin },
  });
  expect(created.status()).toBe(201);
  await enterRoom(page, panel, room);
  const composer = panel.getByRole("combobox", { name: `Message ${room}` });
  await composer.click();
  await composer.pressSequentially("Hold this one");
  await composer.press("Enter");
  const message = panel.getByRole("listitem").filter({ hasText: "Hold this one" });
  await expect(message).toBeVisible();
  const id = await message.getAttribute("id");

  // The person's rocket is held on its way to the server.
  let release!: () => void;
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route(/\/reactions\/rocket$/, async (route) => {
    await held;
    await route.fallback();
  });
  const other = await browser.newContext({ baseURL });
  // A failed step still lets the held request go and closes the second person's browser.
  try {
    await (await toolbarOf(message)).getByRole("button", { name: "Add reaction" }).click();
    await page.getByRole("button", { name: "Rocket", exact: true }).click();
    const rocket = message.getByRole("button", {
      name: "Rocket, 1 reaction, including yours",
    });
    await expect(rocket).toBeVisible();

    // Meanwhile someone else reacts, and the stream brings the message as the server has it.
    const guestPage = await other.newPage();
    await signUp(guestPage.request, baseURL, "reactor");
    const guestPanel = await openChat(guestPage);
    await enterRoom(guestPage, guestPanel, room);
    const seen = guestPanel.locator(`#${id}`);
    await (await toolbarOf(seen)).getByRole("button", { name: "Add reaction" }).click();
    await guestPage.getByRole("button", { name: "Fire", exact: true }).click();
    await expect(message.getByRole("button", { name: "Fire, 1 reaction" })).toBeVisible();
    await expect(rocket).toBeVisible();

    release();
    await expect(seen.getByRole("button", { name: "Rocket, 1 reaction" })).toBeVisible();
    await expect(rocket).toBeVisible();
  } finally {
    release();
    await other.close();
  }
});

test("simulated people populate public rooms and answer mentions live", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const visitor = await signUp(page.request, baseURL, "visitor");
  const panel = await openChat(page);
  await enterRoom(page, panel, "Lobby");
  const messages = panel.getByRole("list").first().getByRole("listitem");
  // The last hour plays as the room opens: a page of messages from several people.
  await expect(messages.first()).toBeVisible();
  expect(await messages.count()).toBeGreaterThanOrEqual(20);
  // With a message's reaction picker open, the pointer crossing other messages on its way to
  // the picker leaves the toolbar where it is.
  const ids = await panel
    .locator('li[id^="message-"]')
    .evaluateAll((items) => items.map((item) => item.id));
  const picked = panel.locator(`#${ids.at(-2)}`);
  const crossed = panel.locator(`#${ids.at(-6)}`);
  const picker = page.getByRole("button", { name: "Fire", exact: true });
  // New lines can scroll another message under the pointer before the click lands; try again.
  await expect(async () => {
    await picked.hover();
    await picked.getByRole("button", { name: "Add reaction" }).click({ timeout: 2_000 });
    await expect(picker).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await crossed.hover({ force: true });
  await expect(picked.getByRole("toolbar")).toBeVisible();
  await expect(crossed.getByRole("toolbar")).toHaveCount(0);
  await picker.click();
  await expect(
    picked.getByRole("button", { name: /^Fire, \d+ reactions?, including yours$/ }),
  ).toBeVisible();
  // Typing @ suggests the room's recent authors; Escape closes the list and keeps the text.
  const box = panel.getByRole("combobox", { name: "Message Lobby" });
  await box.click();
  await box.pressSequentially("@");
  const people = page.getByRole("listbox", { name: "People" });
  await expect.poll(() => people.getByRole("option").count()).toBeGreaterThanOrEqual(3);
  await page.waitForTimeout(500);
  await page.screenshot({
    path: `.artifacts/chat-actions/mention-${test.info().project.name}.png`,
  });
  await box.press("Escape");
  await expect(people).toHaveCount(0);
  await expect(box).toHaveValue("@");
  // Natural scenes can be quiet. A unique mention guarantees a reply to this visitor.
  const prompt = `@mira_k hello ${unique()}`;
  await box.fill(prompt);
  await box.press("Enter");
  await expect
    .poll(() => panel.getByText(/is typing|are typing/).isVisible(), {
      timeout: 30_000,
      intervals: [100],
    })
    .toBe(true);
  await expect(
    panel.getByRole("button", {
      name: new RegExp(`^Replying to @${visitor.username}.*${prompt}$`),
    }),
  ).toBeVisible({ timeout: 30_000 });
});

test(
  "people ping markets with $ or a named token and rooms with #, private rooms staying hidden",
  PHONE,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const room = `Pings ${unique()}`;
    const desk = `Desk ${unique()}`;
    await signUp(page.request, baseURL, "pinger");
    // Open the terminal on ETH-PERP so clicking a BTC ping proves the chart switches to BTC-PERP.
    await page.goto("/dashboard/terminal?instrument=ETH-PERP");
    await hydrated(page);
    await expect(page.getByRole("region", { name: "ETH perpetual chart" })).toBeVisible();
    await page.getByRole("tab", { name: "Chat" }).click();
    const panel = page.getByRole("tabpanel", { name: "Chat" });

    // A public room for everyone, and a private one only its creator is in.
    for (const body of [{ name: room }, { name: desk, password: "desk secret" }]) {
      const created = await page.evaluate(async (data) => {
        const response = await fetch("/api/chat/rooms", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        return response.status;
      }, body);
      expect(created).toBe(201);
    }
    await enterRoom(page, panel, room);

    const other = await browser.newContext({ baseURL });
    const viewerPage = await other.newPage();
    await signUp(viewerPage.request, baseURL, "viewer");
    await viewerPage.goto("/dashboard/terminal?instrument=ETH-PERP");
    await hydrated(viewerPage);
    await viewerPage.getByRole("tab", { name: "Chat" }).click();
    const viewerPanel = viewerPage.getByRole("tabpanel", { name: "Chat" });
    await enterRoom(viewerPage, viewerPanel, room);

    // A token named in passing is offered in the composer's toolbar; dismissing keeps the text.
    const box = panel.getByRole("combobox", { name: `Message ${room}` });
    await box.click();
    await box.pressSequentially("Btc will improve right?");
    const hint = panel.getByRole("button", { name: "Ping BTC perpetual" });
    await expect(hint).toBeVisible();
    await panel.getByRole("button", { name: "Don't ping BTC" }).click();
    await expect(hint).toHaveCount(0);
    await expectDraft(box, "Btc will improve right?");

    // Clearing forgets the dismissal; taking the offer turns the word into the ping in place.
    await box.fill("");
    await box.pressSequentially("Btc will improve right?");
    await hint.click();
    await expectDraft(box, "$BTC-PERP will improve right?");
    await expect(hint).toHaveCount(0);

    // $ suggests markets like @ suggests people.
    await box.press("End");
    await box.pressSequentially(" vs $eth");
    const markets = panel.getByRole("listbox", { name: "Markets" });
    await expect(markets.getByRole("option").first()).toContainText("ETH-PERP");
    await box.press("Enter");
    await expectDraft(box, "$BTC-PERP will improve right? vs $ETH-PERP ");
    await box.press("Enter");

    // Both participants see the chips with their snapshot price.
    const hostPing = panel.getByRole("button", { name: /^Open BTC perpetual chart, \$[\d,]+/ });
    await expect(hostPing).toBeVisible();
    await expect(hostPing).toContainText("BTC");
    await expect(panel.getByRole("button", { name: /^Open ETH perpetual chart/ })).toBeVisible();
    const viewerPing = viewerPanel.getByRole("button", {
      name: /^Open BTC perpetual chart, \$[\d,]+/,
    });
    await expect(viewerPing).toBeVisible({ timeout: 10_000 });

    // Clicking the ping switches the terminal's chart and URL to BTC-PERP.
    await viewerPing.click();
    await expect(viewerPage.getByRole("region", { name: "BTC perpetual chart" })).toBeVisible();
    await expect(viewerPage).toHaveURL(/instrument=BTC-PERP/);

    // # suggests the rooms the person can open, the private one among them.
    await box.pressSequentially(`Talk in #${desk.slice(0, 6)}`);
    const channels = panel.getByRole("listbox", { name: "Channels" });
    await expect(channels.getByRole("option", { name: desk })).toBeVisible();
    await box.press("Enter");
    await box.pressSequentially(`or #${room}`);
    await box.press("Enter");
    await expectDraft(box, `Talk in #${desk} or #${room} `);
    await box.press("Enter");

    // Its creator sees the private room by name; the viewer, who is not in it, never does.
    await expect(panel.getByRole("button", { name: `Open ${desk}, private room` })).toBeVisible();
    const viewerLine = viewerPanel.getByRole("listitem").filter({ hasText: "Talk in" });
    await expect(viewerLine).toContainText("no-access", { timeout: 10_000 });
    await expect(viewerLine).not.toContainText(desk);
    await expect(viewerLine.getByRole("button", { name: `Open ${room}` })).toBeVisible();

    // Ignoring the offer sends plain text without a chip.
    await box.fill("Eth looks steady");
    await expect(panel.getByRole("button", { name: "Ping ETH perpetual" })).toBeVisible();
    await box.press("Enter");
    const plain = panel.getByRole("listitem").filter({ hasText: "Eth looks steady" });
    await expect(plain).toBeVisible();
    await expect(plain.getByRole("button", { name: /^Open ETH/ })).toHaveCount(0);

    await other.close();
  },
);
