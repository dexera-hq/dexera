import type { Page } from "@playwright/test";
import {
  expect,
  fitsViewport,
  hydrated,
  ingestContext,
  ingestNews,
  intelligenceSection,
  openIntelligence,
  PHONE,
  settled,
  test,
} from "./fixtures";

test.beforeAll(async () => {
  await ingestNews();
  await ingestContext();
});

const LAYOUT_KEY = "dexera.intelligence.layout";
const DEFAULT_ORDER = ["news", "outlook", "positioning", "funding", "calendar", "seasonality"];

/** The modules on the overview, in the order the page reads them. */
const order = (page: Page) =>
  page.locator("[data-module]").evaluateAll((cards) => cards.map((card) => card.dataset.module));

const card = (page: Page, id: string) => page.locator(`[data-module="${id}"]`);
/** The overview's own announcements, apart from the drag and drop ones. */
const live = (page: Page) => page.locator('section[aria-label="Overview"] > p[role=status]');
const add = (page: Page) => page.getByRole("region", { name: /^(Add a module|Every module)/ });

async function openOverview(page: Page, baseURL: string | undefined, label: string) {
  await openIntelligence(page, baseURL, label);
  await expect(page.locator("[data-module]")).toHaveCount(DEFAULT_ORDER.length);
  await expect.poll(() => order(page)).toEqual(DEFAULT_ORDER);
}

test("A card moves by keyboard, by its menu and by pointer, and the order is kept", async ({
  page,
  baseURL,
}) => {
  await openOverview(page, baseURL, "layoutmove");

  // The handle picks the card up, the arrows carry it and Space drops it, said aloud as it goes.
  const handle = page.getByRole("button", { name: "Move Outlook" });
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(page.locator("[id^=DndLiveRegion]")).toHaveText(
    "Picked up Outlook, position 2 of 6.",
  );
  // dnd-kit measures where cards can land just after the pick up: a key pressed before that does
  // nothing, so the key is pressed again until it lands. Nothing lies left of the first place.
  await expect(async () => {
    await page.keyboard.press("ArrowLeft");
    expect(await order(page)).toEqual(["outlook", "news", ...DEFAULT_ORDER.slice(2)]);
  }).toPass({ timeout: 5_000 });
  await page.keyboard.press("Space");
  await expect(page.locator("[id^=DndLiveRegion]")).toContainText(
    "Outlook dropped in position 1 of 6",
  );

  // The menu moves it too, and says where it went.
  await page.getByRole("button", { name: "Outlook options" }).click();
  await page.getByRole("menuitem", { name: "Move later" }).click();
  await expect(live(page)).toHaveText("Outlook moved to position 2 of 6.");
  await expect.poll(() => order(page)).toEqual(DEFAULT_ORDER);

  // A mouse drags a card by its header onto another's place.
  const from = await card(page, "positioning").locator("header").boundingBox();
  const to = await card(page, "funding").boundingBox();
  if (!from || !to) throw new Error("The cards have no box.");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(() => order(page))
    .toEqual(["news", "outlook", "funding", "positioning", "calendar", "seasonality"]);
  // Letting go is not a click on the card's title.
  await expect(intelligenceSection(page, "Overview")).toHaveAttribute("aria-current", "page");

  // This browser keeps the order.
  await settled(page);
  await page.reload();
  await hydrated(page);
  await expect
    .poll(() => order(page))
    .toEqual(["news", "outlook", "funding", "positioning", "calendar", "seasonality"]);
});

test("A card resizes by its menu, its corner and the arrow keys", async ({ page, baseURL }) => {
  await openOverview(page, baseURL, "layoutsize");
  const funding = card(page, "funding");
  await expect(funding).toHaveAttribute("data-size", "small");

  await page.getByRole("button", { name: "Funding options" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Tall" }).click();
  await expect(funding).toHaveAttribute("data-size", "tall");
  await expect(live(page)).toHaveText("Funding is tall.");

  // The corner snaps to the nearest size: half a tall card shorter makes it small again.
  const grip = page.getByRole("button", { name: /^Resize Funding/ });
  await funding.scrollIntoViewIfNeeded();
  await funding.hover();
  const box = await grip.boundingBox();
  const height = (await funding.boundingBox())?.height ?? 0;
  if (!box) throw new Error("The corner has no box.");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - height / 2, { steps: 8 });
  await expect(funding).toHaveAttribute("data-size", "small");
  await page.mouse.up();
  await expect(funding).toHaveAttribute("data-size", "small");

  // Arrow keys on the corner: right makes it wider, down taller.
  await grip.focus();
  await page.keyboard.press("ArrowRight");
  await expect(funding).toHaveAttribute("data-size", "wide");
  await page.keyboard.press("ArrowDown");
  await expect(funding).toHaveAttribute("data-size", "large");

  await settled(page);
  await page.reload();
  await hydrated(page);
  await expect(card(page, "funding")).toHaveAttribute("data-size", "large");
});

test("A hidden module comes back from the last card, and Reset restores the default", async ({
  page,
  baseURL,
}) => {
  await openOverview(page, baseURL, "layouthide");
  // The default layout has nothing to add or reset: no last card.
  await expect(add(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Positioning options" }).click();
  await page.getByRole("menuitem", { name: "Hide" }).click();
  await expect(card(page, "positioning")).toHaveCount(0);
  await expect(live(page)).toHaveText("Positioning hidden. The last card adds it back.");
  // Focus moves to the card that adds it back.
  const again = add(page).getByRole("button", { name: "Add Positioning" });
  await expect(again).toBeFocused();

  await settled(page);
  await page.reload();
  await hydrated(page);
  await expect(card(page, "positioning")).toHaveCount(0);

  await add(page).getByRole("button", { name: "Add Positioning" }).click();
  await expect(card(page, "positioning")).toBeVisible();
  await expect.poll(async () => (await order(page)).at(-1)).toBe("positioning");
  await expect(card(page, "positioning").getByRole("link", { name: "Positioning" })).toBeFocused();

  // Every module shown leaves the last card nothing to do. Any card's menu resets the layout.
  await expect(add(page)).toHaveCount(0);
  await page.getByRole("button", { name: "News options" }).click();
  await page.getByRole("menuitem", { name: "Reset layout" }).click();
  await expect(live(page)).toHaveText("Layout reset.");
  await expect.poll(() => order(page)).toEqual(DEFAULT_ORDER);
  await expect(add(page)).toHaveCount(0);

  // Every module hidden leaves the last card alone, offering them all.
  for (const id of DEFAULT_ORDER) {
    const name = await card(page, id).locator("h2").innerText();
    await page.getByRole("button", { name: `${name} options` }).click();
    await page.getByRole("menuitem", { name: "Hide" }).click();
  }
  await expect(page.locator("[data-module]")).toHaveCount(0);
  await expect(add(page).getByRole("heading")).toHaveText("Every module is hidden");
  await expect(add(page).getByRole("button", { name: /^Add / })).toHaveCount(6);
  await add(page).getByRole("button", { name: "Reset layout" }).click();
  await expect.poll(() => order(page)).toEqual(DEFAULT_ORDER);
});

test("A corrupt stored layout falls back to the default", async ({ page, baseURL }) => {
  await openOverview(page, baseURL, "layoutcorrupt");
  for (const stored of ["{not json", '{"version":99,"modules":[]}', '{"version":1,"modules":7}']) {
    await page.evaluate(([key, value]) => localStorage.setItem(key!, value!), [LAYOUT_KEY, stored]);
    await settled(page);
    await settled(page);
    await page.reload();
    await hydrated(page);
    await expect.poll(() => order(page)).toEqual(DEFAULT_ORDER);
  }
});

test("The market followed and the section live in the address", async ({ page, baseURL }) => {
  await openOverview(page, baseURL, "layoutmarket");
  await page.getByRole("button", { name: "Market: all markets" }).click();
  await page.getByRole("dialog", { name: "Market" }).getByRole("searchbox").fill("eth");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?market=ETH-PERP$/);
  // Every card follows it.
  await expect(card(page, "seasonality")).toContainText("ETH");
  await expect(card(page, "funding")).toContainText("ETH");

  // A section keeps it, and back returns to the overview.
  await intelligenceSection(page, "Funding").click();
  await expect(page).toHaveURL(/\?view=funding&market=ETH-PERP$/);
  await expect(page.getByRole("region", { name: "ETH funding" })).toBeVisible();
  await page.goBack();
  await expect(intelligenceSection(page, "Overview")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Market: ETH" })).toBeVisible();

  // A shared link opens on the same place.
  await settled(page);
  await page.goto("/dashboard/intelligence?view=seasonality&market=SOL-PERP");
  await expect(intelligenceSection(page, "Seasonality")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Market: SOL" })).toBeVisible();
  // An address naming nothing known opens the overview on every market.
  await settled(page);
  await page.goto("/dashboard/intelligence?view=nowhere&market=NOPE");
  await expect(intelligenceSection(page, "Overview")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Market: all markets" })).toBeVisible();
});

test(
  "A phone shows one column and moves cards through their menus",
  PHONE,
  async ({ page, baseURL, isMobile }) => {
    test.skip(!isMobile, "A phone only");
    await openOverview(page, baseURL, "layoutphone");
    expect(await fitsViewport(page)).toBe(true);
    // One column: every card starts at the same left edge.
    const lefts = await page
      .locator("[data-module]")
      .evaluateAll((cards) => cards.map((each) => Math.round(each.getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(1);
    // No handles or corners on a touch screen.
    await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Resize / })).toHaveCount(0);

    await page.getByRole("button", { name: "Outlook options" }).click();
    await page.getByRole("menuitem", { name: "Move earlier" }).click();
    await expect.poll(() => order(page)).toEqual(["outlook", "news", ...DEFAULT_ORDER.slice(2)]);
    await page.getByRole("button", { name: "Outlook options" }).click();
    await page.getByRole("menuitem", { name: "Hide" }).click();
    await expect(add(page).getByRole("button", { name: "Add Outlook" })).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
  },
);
