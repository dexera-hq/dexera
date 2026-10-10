import type { Locator, Page } from "@playwright/test";
import { expect, hydrated, signUp, test } from "./fixtures";

/** A one pixel PNG. Profile pictures are set through the API until settings exist. */
const PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Opens the terminal's Chat tab, before any room is open. */
async function openChat(page: Page) {
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("tab", { name: "Chat" }).click();
  const panel = page.getByRole("tabpanel", { name: "Chat" });
  await expect(panel.getByRole("button", { name: "Choose a room" })).toBeVisible();
  return panel;
}

/** Opens the room search from the chat header's room switcher. */
async function searchRooms(page: Page, panel: Locator) {
  await panel.getByRole("button", { name: /room/i }).first().click();
  const search = page.getByRole("dialog", { name: "Rooms" });
  await expect(search.getByRole("combobox", { name: "Search rooms" })).toBeFocused();
  return search;
}

test("people chat under their usernames and pictures in private rooms that only a name and password open", async ({
  page,
  browser,
  baseURL,
}) => {
  // The guest's stream notices the deleted room at its next heartbeat, up to 15 seconds later.
  test.setTimeout(90_000);
  const room = `Desk ${unique()}`;
  const hostAccount = await signUp(page.request, baseURL, "host");
  const host = await openChat(page);
  // The chat no longer edits names or pictures; settings will. Until then the host sets a
  // picture through the account route, which stores it in R2.
  await expect(host.getByRole("button", { name: /profile/i })).toHaveCount(0);
  const uploaded = await page.evaluate(async (image) => {
    const response = await fetch("/api/account/avatar", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image }),
    });
    return { status: response.status, body: await response.json() };
  }, PIXEL_PNG);
  expect(uploaded.status).toBe(200);
  const { avatar } = uploaded.body;

  await (await searchRooms(page, host)).getByRole("button", { name: "Create room" }).click();
  const create = page.getByRole("dialog", { name: "Create a room" });
  await create.getByRole("textbox", { name: "Room name" }).fill(room);
  await create.getByRole("checkbox", { name: "Private" }).check();
  await create.getByLabel("Password").fill("correct horse");
  await create.getByRole("button", { name: "Create room" }).click();
  await expect(host.getByRole("heading", { name: room })).toBeVisible();
  const composer = host.getByRole("combobox", { name: `Message ${room}` });
  await composer.click();
  await composer.pressSequentially("Welcome to the desk");
  await composer.press("Enter");
  await expect(host.getByText("Welcome to the desk")).toBeVisible();
  // A second message in a row sits under the first without repeating the name and picture.
  await composer.pressSequentially("Grab a seat");
  await composer.press("Enter");
  const followUp = host.getByRole("listitem").filter({ hasText: "Grab a seat" });
  await expect(followUp).toBeVisible();
  await expect(followUp.getByRole("img")).toHaveCount(0);

  // Someone else does not see the private room, and needs its exact password to join.
  const other = await browser.newContext({ baseURL });
  const guestPage = await other.newPage();
  const guestAccount = await signUp(guestPage.request, baseURL, "guest");
  const guest = await openChat(guestPage);
  const search = await searchRooms(guestPage, guest);
  await search.getByRole("combobox", { name: "Search rooms" }).fill(room);
  // Once the list has loaded, nothing matches: there may be no public rooms at all.
  await expect(search.getByText(/^No (matching )?rooms/)).toBeVisible();
  await expect(search.getByRole("option")).toHaveCount(0);
  await search.getByRole("button", { name: "Join private room" }).click();
  const join = guestPage.getByRole("dialog", { name: "Join a private room" });
  await join.getByRole("textbox", { name: "Room name" }).fill(room.toLowerCase());
  await join.getByLabel("Password").fill("wrong horse");
  await join.getByRole("button", { name: "Join room" }).click();
  await expect(join.getByText("No room matches that name and password.").first()).toBeVisible();
  await join.getByLabel("Password").fill("correct horse");
  await join.getByRole("button", { name: "Join room" }).click();

  // The guest reads the history with the host's name beside it, and replies live.
  await expect(guest.getByText("Welcome to the desk")).toBeVisible();
  const reply = guest.getByRole("combobox", { name: `Message ${room}` });
  await reply.click();
  await reply.pressSequentially("Thanks for the invite");
  await reply.press("Enter");
  // The guest has no picture, so the host sees their initials beside their username.
  const message = host.getByRole("listitem").filter({ hasText: "Thanks for the invite" });
  await expect(message).toBeVisible();
  await expect(message.getByText(guestAccount.username, { exact: true })).toBeVisible();
  await expect(message.getByRole("img", { name: guestAccount.username })).toBeVisible();

  // Beside the host's message, the guest sees the host's username and loaded picture.
  const hosted = guest.getByRole("listitem").filter({ hasText: "Welcome to the desk" });
  await expect(hosted.getByText(hostAccount.username, { exact: true })).toBeVisible();
  const picture = hosted.locator(`img[src="/api/avatars/${avatar}"]`);
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(1);

  // The joined room is now listed in the guest's room search, among their private rooms, without
  // the delete button only its creator has.
  const listed = await searchRooms(guestPage, guest);
  await expect(
    listed.getByRole("group", { name: "Your private rooms" }).getByRole("option", { name: room }),
  ).toBeVisible();
  await expect(listed.getByRole("button", { name: `Delete ${room}` })).toHaveCount(0);
  await guestPage.keyboard.press("Escape");

  // The host deletes the room after confirming in place; cancelling keeps it, and Escape closes
  // only the confirmation, not the search around it.
  const rooms = await searchRooms(page, host);
  const remove = rooms.getByRole("button", { name: `Delete ${room}`, exact: true });
  const confirm = rooms.getByRole("button", {
    name: `Delete ${room} and its messages for everyone`,
  });
  await remove.click();
  await rooms.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(rooms.getByRole("option", { name: room })).toBeVisible();
  await remove.click();
  await expect(confirm).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(rooms).toBeVisible();
  await expect(remove).toBeFocused();
  await remove.click();
  await page.screenshot({ path: ".artifacts/chat/delete-room.png" });
  await confirm.click();
  await expect(rooms.getByRole("option", { name: room })).toHaveCount(0);
  // Focus goes back to the search field rather than the page.
  await expect(rooms.getByRole("combobox", { name: "Search rooms" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(host.getByRole("heading", { name: "No room joined" })).toBeVisible();

  // The guest's open room ends at its stream's next heartbeat and says the room is gone.
  await expect(guest.getByText("That room doesn't exist, or you haven't joined it.")).toBeVisible({
    timeout: 30_000,
  });
  await guest.getByRole("button", { name: "Choose another room" }).click();
  await expect(
    guestPage.getByRole("dialog", { name: "Rooms" }).getByRole("option", { name: room }),
  ).toHaveCount(0);
  await other.close();
});
