import type { Page } from "@playwright/test";
import {
  checkNow,
  evaluateAlerts,
  expect,
  hydrated,
  PHONE,
  runAlertCron,
  signUp,
  test,
} from "./fixtures";

// The page reads times of day and formats dates in its own zone and language; pinning both lets the
// tests set and expect them without depending on the machine running Chromium.
test.use({ timezoneId: "UTC", locale: "en-US" });

/** Opens the terminal's Alerts tab. */
async function openAlerts(page: Page) {
  await page.goto("/dashboard/terminal?instrument=BTC-PERP");
  await hydrated(page);
  await page.getByRole("tab", { name: "Alerts" }).click();
  const panel = page.getByRole("tabpanel", { name: "Alerts" });
  await expect(panel.getByRole("button", { name: /^Running/ })).toBeVisible();
  return panel;
}

/** Fills the open alert form; a level of 1 with Greater than fires on the next evaluation
 *  (`evaluateAlerts`). */
async function fillAlert(page: Page, condition: string, level: string, message?: string) {
  const form = page.getByRole("dialog");
  await form.getByRole("combobox", { name: "Condition" }).click();
  await page.getByRole("option", { name: condition, exact: true }).click();
  await form.getByRole("textbox", { name: "Price" }).fill(level);
  if (message) await form.getByRole("textbox", { name: "Message" }).fill(message);
  return form;
}

/** Opens the account menu shown in this layout: the sidebar's, or the phone top bar's. */
async function accountMenu(page: Page) {
  await page
    .getByRole("button", { name: /^Account menu/ })
    .filter({ visible: true })
    .first()
    .click();
  return page.getByRole("menu");
}

/** Waits until the account menu's entry reads `name`, such as "Notifications, 2". */
async function expectEntry(page: Page, name: string, timeout = 15_000) {
  await expect(async () => {
    const menu = await accountMenu(page);
    try {
      await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible({
        timeout: 1_000,
      });
    } finally {
      await page.keyboard.press("Escape");
    }
  }).toPass({ timeout });
}

/** Opens a panel from the account menu: notifications or the control center. */
async function openFromMenu(page: Page, entry: RegExp) {
  const menu = await accountMenu(page);
  await menu.getByRole("menuitem", { name: entry }).click();
}

test("the alert form searches markets, reads their values and picks an expiration day", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "form");
  // The form's offered times follow the page's clock, which runs from a time of day set here: the
  // test's own clock would leave nothing today in the last minutes before midnight. The page's day
  // is in UTC.
  const today = (hours: number, minutes: number) => {
    const time = new Date();
    time.setUTCHours(hours, minutes, 0, 0);
    return time;
  };
  await page.clock.install({ time: today(10, 2) });
  const panel = await openAlerts(page);
  await panel.getByRole("button", { name: "New alert" }).first().click();
  const form = page.getByRole("dialog", { name: "New alert" });

  // The level's placeholder is the market's current value.
  await expect(form.getByRole("textbox", { name: "Price" })).toHaveAttribute(
    "placeholder",
    /^\d[\d.]*$/,
  );

  // The market opens the market search, which closes on a pick and leaves the form open.
  await form.getByRole("button", { name: "Market" }).click();
  const search = page.getByRole("dialog", { name: "Market search" });
  await search.getByRole("combobox", { name: "Search markets" }).fill("ETH-PERP");
  await search.getByRole("option", { name: /^ETH-PERP/ }).click();
  await expect(search).toBeHidden();
  await expect(form.getByRole("button", { name: "Market" })).toContainText("ETH-PERP");

  // What it watches is a select; the change's placeholder reads the market's change, and no
  // hint repeats it.
  await form.getByRole("combobox", { name: "Watch" }).click();
  await page.getByRole("option", { name: "24h change", exact: true }).click();
  await expect(form.getByRole("textbox", { name: "Change (%)" })).toHaveAttribute(
    "placeholder",
    /^-?\d[\d.]*$/,
  );
  await expect(
    form.getByText(/Percent change over|Traded over|^Now |Keeps running|Stops after it triggers/),
  ).toHaveCount(0);

  // Expires is a date picker that starts at Never, with its time waiting for a day; Escape
  // closes only the calendar.
  const expires = form.getByRole("button", { name: "Expires" });
  const time = form.getByRole("button", { name: /^Time/ });
  await expect(expires).toContainText("Never");
  await expect(time).toBeDisabled();
  await expires.click();
  const calendar = page.getByRole("dialog", { name: "Expires calendar" });
  await expect(calendar).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(calendar).toBeHidden();
  await expect(form).toBeVisible();
  // Today offers no time that has passed: at 10:02 the first is a minute on, at the next step.
  await expires.click();
  await page.keyboard.press("Enter");
  await expect(calendar).toBeHidden();
  await time.click();
  const times = page.getByRole("listbox", { name: "Time options" });
  await expect(times.getByRole("option").first()).toHaveText("10:05");
  await page.keyboard.press("Escape");
  await expect(times).toBeHidden();
  await expect(form).toBeVisible();
  await expires.click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(calendar).toBeHidden();
  await expect(expires).not.toContainText("Never");
  await time.click();
  await page.getByRole("option", { name: "23:05", exact: true }).click();
  await expect(time).toContainText("23:05");
  await expect(form).toBeVisible();

  await form.getByRole("textbox", { name: "Change (%)" }).fill("500");
  await form.getByRole("button", { name: "Create alert" }).click();
  await expect(form).toBeHidden();
  // The alert keeps the market and the picked day.
  await panel.getByRole("button", { name: "Edit alert on ETH perpetual" }).click();
  const edit = page.getByRole("dialog", { name: "Edit alert" });
  await expect(edit.getByRole("button", { name: "Market" })).toContainText("ETH-PERP");
  await expect(edit.getByRole("button", { name: "Expires" })).not.toContainText("Never");
  await expect(edit.getByRole("button", { name: /^Time/ })).toContainText("23:05");
  await page.keyboard.press("Escape");
  await expect(edit).toBeHidden();

  // From 23:54 nothing is left today: the calendar starts tomorrow, at midnight.
  await page.clock.setSystemTime(today(23, 57));
  await panel.getByRole("button", { name: "New alert" }).first().click();
  await expires.click();
  await page.keyboard.press("Enter");
  await expect(calendar).toBeHidden();
  const tomorrow = new Date(today(12, 0).getTime() + 86_400_000);
  await expect(expires).toContainText(
    tomorrow.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }),
  );
  await time.click();
  await expect(times.getByRole("option").first()).toHaveText("00:00");
});

test(
  "alerts are created, fire, and are restarted, edited, copied and deleted",
  PHONE,
  async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    await signUp(page.request, baseURL, "alerts");
    const panel = await openAlerts(page);
    await expect(panel.getByText("No running alerts")).toBeVisible();

    // A level the form cannot read stays in the form, with why.
    await panel.getByRole("button", { name: "New alert" }).first().click();
    let form = await fillAlert(page, "Greater than", "fifty");
    await form.getByRole("button", { name: "Create alert" }).click();
    await expect(form.getByText("Enter a number, like 50010 or 50.01k.").first()).toBeVisible();

    // Greater than a level the price is far above fires on the first evaluation: a toast, the
    // Triggered view and an unread notification.
    await form.getByRole("textbox", { name: "Price" }).fill("1");
    await form.getByRole("textbox", { name: "Message" }).fill("Smoke alert");
    await form.getByRole("button", { name: "Create alert" }).click();
    await expect(form).toBeHidden();
    await evaluateAlerts(page);
    const toasts = page.getByRole("region", { name: /^Notifications/ });
    await expect(toasts.getByText("BTC-PERP went above 1.0")).toBeVisible({
      timeout: 15_000,
    });
    await expect(toasts.getByText("Smoke alert")).toBeVisible();
    const triggered = panel.getByRole("button", { name: "Triggered 1" });
    await expect(triggered).toBeVisible();
    await expectEntry(page, "Notifications, 1");

    // Restarting runs it again, so it fires again.
    await triggered.click();
    await expect(panel.getByText("Smoke alert")).toBeVisible();
    await panel.getByRole("button", { name: "Restart alert on BTC perpetual" }).click();
    await expect(panel.getByRole("button", { name: "Running 1" })).toBeVisible();
    await evaluateAlerts(page);
    await expectEntry(page, "Notifications, 2");

    // Editing a triggered alert saves and restarts it; a level far above the price waits.
    await panel.getByRole("button", { name: "Edit alert on BTC perpetual" }).click();
    form = page.getByRole("dialog", { name: "Edit alert" });
    await form.getByRole("textbox", { name: "Price" }).fill("10m");
    await form.getByRole("button", { name: "Save and restart" }).click();
    await expect(form).toBeHidden();
    await expect(panel.getByRole("button", { name: "Running 1" })).toBeVisible();
    await expect(panel.getByText("Greater than 10,000,000.0")).toBeVisible();

    // Copying opens the same alert as a new one.
    await panel.getByRole("button", { name: "Copy alert on BTC perpetual" }).click();
    form = page.getByRole("dialog", { name: "Copy alert" });
    await expect(form.getByRole("textbox", { name: "Price" })).toHaveValue("10000000");
    await form.getByRole("button", { name: "Create alert" }).click();
    await expect(panel.getByRole("button", { name: "Running 2" })).toBeVisible();

    // Deleting asks in place.
    await panel.getByRole("button", { name: "Delete alert on BTC perpetual" }).first().click();
    await panel.getByRole("button", { name: "Delete alert", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Running 1" })).toBeVisible();

    // The notification center lists both triggers, marks them read and clears them.
    await openFromMenu(page, /^Notifications/);
    const center = page.getByRole("dialog", { name: "Notifications" });
    await expect(center.getByText("BTC-PERP went above 1.0")).toHaveCount(2);
    // The Unread view only marks them read; All also clears the read ones.
    await center.getByRole("button", { name: "Unread", exact: true }).click();
    await expect(center.getByRole("button", { name: "Clear all read" })).toHaveCount(0);
    await center.getByRole("button", { name: "Mark all read" }).click();
    await center.getByRole("button", { name: "All", exact: true }).click();
    await expect(center.getByRole("button", { name: "Mark all read" })).toHaveCount(0);
    await center.getByRole("button", { name: "Clear all read" }).click();
    await expect(center.getByText("BTC-PERP went above 1.0")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expectEntry(page, "Notifications");

    // The notifications are the account's, not the tab's.
    await page.reload();
    await expectEntry(page, "Notifications");
  },
);

test("a late restart response preserves the newer triggered alert from a check", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "alertrace");
  const panel = await openAlerts(page);
  await panel.getByRole("button", { name: "New alert" }).first().click();
  const form = await fillAlert(page, "Greater than", "1", "Restart response race");
  await form.getByRole("button", { name: "Create alert" }).click();
  await expect(form).toBeHidden();
  await evaluateAlerts(page);
  await expectEntry(page, "Notifications, 1");
  await panel.getByRole("button", { name: "Triggered 1" }).click();

  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let delivered!: () => void;
  const responseDelivered = new Promise<void>((resolve) => {
    delivered = resolve;
  });
  const requestFinished = page.waitForEvent("requestfinished", {
    predicate: (request) => /\/api\/alerts\/[^/]+\/restart$/.test(request.url()),
  });
  let restarted!: () => void;
  const restartApplied = new Promise<void>((resolve) => {
    restarted = resolve;
  });
  await page.route("**/api/alerts/*/restart", async (route) => {
    const response = await route.fetch();
    restarted();
    await gate;
    await route.fulfill({ response });
    delivered();
  });
  try {
    await panel.getByRole("button", { name: "Restart alert on BTC perpetual" }).click();
    // The restart lands while its response is held; the next run fires it again.
    await restartApplied;
    await evaluateAlerts(page);
    await expectEntry(page, "Notifications, 2");
    await expect(panel.getByRole("button", { name: "Triggered 1" })).toBeVisible();
  } finally {
    release();
  }
  await responseDelivered;
  await requestFinished;
  // Let the browser consume the response and commit its resulting render before inspecting it.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(panel.getByRole("button", { name: "Edit alert on BTC perpetual" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Triggered 1" })).toBeVisible();
});

test("a view's menu restarts or deletes all of its alerts at once", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  await signUp(page.request, baseURL, "bulk");
  const panel = await openAlerts(page);
  // An empty view has nothing to act on.
  await expect(panel.getByRole("button", { name: "More actions" })).toBeDisabled();

  // Two alerts that fire at once, and one far above the price that waits.
  for (const level of ["1", "2", "10m"]) {
    await panel.getByRole("button", { name: "New alert" }).first().click();
    const form = await fillAlert(page, "Greater than", level);
    await form.getByRole("button", { name: "Create alert" }).click();
    await expect(form).toBeHidden();
  }
  await evaluateAlerts(page);
  await expect(panel.getByRole("button", { name: "Triggered 2" })).toBeVisible();
  await expectEntry(page, "Notifications, 2");

  // Restart all runs both again, so both fire again.
  await panel.getByRole("button", { name: "Triggered 2" }).click();
  await panel.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Restart all" }).click();
  await expect(panel.getByRole("button", { name: "Running 3" })).toBeVisible();
  await evaluateAlerts(page);
  await expectEntry(page, "Notifications, 4");
  await expect(panel.getByRole("button", { name: "Triggered 2" })).toBeVisible();

  // Delete all asks first; cancelling keeps them.
  await panel.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete all" }).click();
  let confirm = page.getByRole("dialog", {
    name: "Delete all 2 triggered alerts?",
  });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  await expect(
    panel.getByRole("list", { name: "Triggered alerts" }).getByRole("listitem"),
  ).toHaveCount(2);
  await panel.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete all" }).click();
  await confirm.getByRole("button", { name: "Delete 2 alerts" }).click();
  await expect(confirm).toBeHidden();
  await expect(panel.getByText("Nothing triggered yet")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Running 1" })).toBeVisible();

  // Running's menu deletes the one still waiting.
  await panel.getByRole("button", { name: "Running 1" }).click();
  await panel.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete all" }).click();
  confirm = page.getByRole("dialog", { name: "Delete the running alert?" });
  await confirm.getByRole("button", { name: "Delete 1 alert" }).click();
  await expect(panel.getByText("No running alerts")).toBeVisible();

  // The notifications they sent stay.
  await page.reload();
  await expectEntry(page, "Notifications, 4");
});

test("focus hides alerts, badges included, until the session ends", async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  await signUp(page.request, baseURL, "focus");
  const panel = await openAlerts(page);
  await openFromMenu(page, /^Control center/);
  const controls = page.getByRole("dialog", { name: "Control center" });
  // The tile starts a trading session at its preset's length.
  await controls.getByRole("button", { name: "Focus Off", exact: true }).click();
  await expect(controls.getByRole("button", { name: /^Session Until/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");
  await expectEntry(page, "Control center, Focus on");

  await panel.getByRole("button", { name: "New alert" }).first().click();
  const form = await fillAlert(page, "Greater than", "1");
  await form.getByRole("button", { name: "Create alert" }).click();
  await expect(form).toBeHidden();
  await evaluateAlerts(page);
  // The trigger waits in the notification center, without a toast or a count.
  await openFromMenu(page, /^Notifications/);
  const center = page.getByRole("dialog", { name: "Notifications" });
  await expect(center.getByText(/^BTC-PERP/).first()).toBeVisible({
    timeout: 15_000,
  });
  await page.keyboard.press("Escape");
  await expectEntry(page, "Notifications");
  await expect(
    page.getByRole("region", { name: /^Notifications/ }).getByRole("listitem"),
  ).toHaveCount(0);

  // The setting is a cookie, so it holds after a reload.
  await page.reload();
  await hydrated(page);
  await expectEntry(page, "Control center, Focus on");
  await expectEntry(page, "Notifications");

  // Ending the session brings the count back.
  await openFromMenu(page, /^Control center/);
  await controls.getByRole("button", { name: /^Session Until/ }).click();
  await page.keyboard.press("Escape");
  await expectEntry(page, "Notifications, 1");
});

test(
  "control center details set a session, choose kinds, stream and deafen",
  PHONE,
  async ({ page, baseURL }) => {
    await signUp(page.request, baseURL, "details");
    await page.goto("/dashboard/terminal");
    await hydrated(page);
    await openFromMenu(page, /^Control center/);
    const controls = page.getByRole("dialog", { name: "Control center" });

    // The Focus detail: a preset and a length apply only when the session starts.
    await controls.getByRole("button", { name: "Focus session" }).click();
    const focus = controls.getByRole("dialog", { name: "Focus" });
    await expect(focus.getByRole("button", { name: "Close" })).toBeFocused();
    await focus.getByRole("radio", { name: "Backtest" }).click();
    const dial = focus.getByRole("slider", { name: "Session length" });
    await expect(dial).toHaveAttribute("aria-valuenow", "45");
    await dial.press("End");
    await expect(dial).toHaveAttribute("aria-valuenow", "120");
    await focus.getByRole("button", { name: "Start session" }).click();
    await expect(focus).toBeHidden();
    await expect(controls.getByRole("button", { name: /^Backtest Until/ })).toBeVisible();

    // Kinds, then the pause; Escape closes the detail, not the panel, and returns to its chevron.
    await controls.getByRole("button", { name: "Notification settings" }).click();
    const settings = controls.getByRole("dialog", { name: "Notifications" });
    await settings.getByRole("switch", { name: "Chat mentions" }).click();
    await settings.getByRole("switch", { name: "Delisted markets" }).click();
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();
    await expect(controls.getByRole("button", { name: "Notifications Alerts only" })).toBeVisible();
    await controls.getByRole("button", { name: "Notification settings" }).click();
    await settings.getByRole("switch", { name: "All notifications" }).click();
    await expect(settings.getByText("Paused until you resume")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();
    await expect(controls.getByRole("button", { name: "Notification settings" })).toBeFocused();
    await expect(controls.getByRole("button", { name: "Notifications Paused" })).toBeVisible();

    // The volume's icon deafens; setting a volume undeafens.
    const volume = controls.getByRole("slider", { name: "Alert volume" });
    const deafen = controls.getByRole("button", { name: "Deafen" });
    await deafen.click();
    await expect(deafen).toHaveAttribute("aria-pressed", "true");
    await expect(volume).toHaveAttribute("aria-valuetext", "Deafened");
    await volume.press("ArrowRight");
    await expect(volume).toHaveAttribute("aria-valuenow", "61");
    await expect(deafen).toHaveAttribute("aria-pressed", "false");

    // Streaming blurs private details, such as the email in the account menu.
    await controls.getByRole("button", { name: "Streaming Off" }).click();
    await expect(
      controls.getByRole("button", { name: /^Streaming Private info hidden/ }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(controls).toBeHidden();
    const menu = await accountMenu(page);
    const email = menu.locator("[data-sensitive]").first();
    await expect(email).toHaveCSS("filter", /blur/);
    await page.keyboard.press("Escape");
    await expectEntry(page, "Control center, Focus on");
  },
);

test("a chat mention reaches the person mentioned, unless they turn mentions off", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const mentioned = await signUp(page.request, baseURL, "heard");
  await page.goto("/dashboard/terminal");
  await hydrated(page);

  const other = await browser.newContext({ baseURL });
  try {
    const caller = await other.newPage();
    await signUp(caller.request, baseURL, "caller");
    // The session cookie is Secure, so calls go from the page, which the browser trusts on
    // localhost, as the chat smoke tests do.
    await caller.goto("/dashboard/terminal");
    const room = `Pit ${Date.now().toString(36)}`;
    const posted = await caller.evaluate(
      async ({ room, body }) => {
        const send = (path: string, data: unknown) =>
          fetch(path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          });
        const created = await send("/api/chat/rooms", { name: room });
        if (created.status !== 201) return created.status;
        const { id } = await created.json();
        return (await send(`/api/chat/rooms/${id}/messages`, { body })).status;
      },
      { room, body: `@${mentioned.username} the bid is back` },
    );
    expect(posted).toBe(201);

    // A toast, the count, and the notification center with the room and what was said, from
    // the tab's next check, which focusing it brings forward.
    await checkNow(page);
    await expect(page.getByText(`mentioned you in ${room}`).first()).toBeVisible();
    await expectEntry(page, "Notifications, 1");
    await openFromMenu(page, /^Notifications/);
    const center = page.getByRole("dialog", { name: "Notifications" });
    await expect(center.getByText("the bid is back").first()).toBeVisible();
    await page.keyboard.press("Escape");

    // With mentions off, they show nowhere, and the count leaves them out.
    await openFromMenu(page, /^Control center/);
    const controls = page.getByRole("dialog", { name: "Control center" });
    await controls.getByRole("button", { name: "Notification settings" }).click();
    await controls.getByRole("switch", { name: "Chat mentions" }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expectEntry(page, "Notifications");
  } finally {
    await other.close();
  }
});

// Desktop only: phones have no sidebar to collapse.
test("the account menu opens its panels beside the collapsed sidebar's account", async ({
  page,
  baseURL,
}) => {
  await signUp(page.request, baseURL, "panels");
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  // The panel opens where the menu was, under the pointer; the closing menu must not take
  // focus back and dismiss it.
  for (const [entry, panel] of [
    [/^Control center/, "Control center"],
    [/^Notifications/, "Notifications"],
  ] as const) {
    await openFromMenu(page, entry);
    const dialog = page.getByRole("dialog", { name: panel });
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(500);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: /^Account menu/ }).first()).toBeFocused();
  }
});

test("two tabs hear of one trigger once each, on their own checks", async ({
  page,
  context,
  baseURL,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium", "The same client code on every layout.");
  test.setTimeout(60_000);
  await signUp(page.request, baseURL, "twotabs");
  const other = await context.newPage();
  const tabs = [page, other];
  for (const tab of tabs) {
    await tab.goto("/dashboard/terminal?instrument=BTC-PERP");
    await hydrated(tab);
  }
  // Another device's alert, already past its level, fires on the next run, with no tab focused.
  const created = await page.request.post("/api/alerts", {
    headers: { origin: baseURL ?? "" },
    data: {
      instrument: "BTC-PERP",
      metric: "price",
      condition: "above",
      level: 1,
      frequency: "once",
      message: "Across tabs",
    },
  });
  expect(created.status()).toBe(201);
  await Promise.all([runAlertCron(), runAlertCron()]);
  // Each tab hears of it from its own check within its interval, and only once: one unread
  // notification each, which stays, unlike its toast.
  for (const tab of tabs) await expectEntry(tab, "Notifications, 1", 30_000);
  const list = await (await page.request.get("/api/notifications")).json();
  expect(list.notifications).toHaveLength(1);
});

test(
  "funding rate and open interest alerts fire on perpetuals and stay unavailable on spot",
  PHONE,
  async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    await signUp(page.request, baseURL, "perpalerts");
    const panel = await openAlerts(page);

    await panel.getByRole("button", { name: "New alert" }).first().click();
    const form = page.getByRole("dialog", { name: "New alert" });

    // On a perpetual market, Funding rate and Open interest are offered with the market's value.
    await form.getByRole("combobox", { name: "Watch" }).click();
    await page.getByRole("option", { name: "Funding rate", exact: true }).click();
    const funding = form.getByRole("textbox", { name: "Funding (% per hour)" });
    await expect(funding).toHaveAttribute("placeholder", /^-?\d[\d.]*$/);
    await form.getByRole("button", { name: "Use current rate" }).click();
    await expect(funding).toHaveValue(/^-?\d[\d.]*$/);
    // What a typed rate means a year, so 0.01 an hour is not mistaken for a small cost.
    await funding.fill("0.01");
    await expect(funding).toHaveAccessibleDescription("+87.60% a year");

    // Switching to a spot market resets a perpetual-only metric to Price and hides perp options.
    await form.getByRole("button", { name: "Market" }).click();
    const search = page.getByRole("dialog", { name: "Market search" });
    await search.getByRole("radio", { name: "Spot", exact: true }).click();
    await search.getByRole("option", { name: /BTC-USDC/ }).click();
    await expect(form.getByRole("textbox", { name: "Price" })).toBeVisible();
    await form.getByRole("combobox", { name: "Watch" }).click();
    await expect(page.getByRole("option", { name: "Funding rate", exact: true })).toHaveCount(0);
    await expect(page.getByRole("option", { name: "Open interest", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Switch back to BTC-PERP and create an Open interest alert that fires on the next tick.
    await form.getByRole("button", { name: "Market" }).click();
    const perpSearch = page.getByRole("dialog", { name: "Market search" });
    await perpSearch.getByRole("radio", { name: "All", exact: true }).click();
    await perpSearch.getByRole("combobox", { name: "Search markets" }).fill("BTC-PERP");
    await perpSearch.getByRole("option", { name: /^BTC-PERP/ }).click();
    await form.getByRole("combobox", { name: "Watch" }).click();
    await page.getByRole("option", { name: "Open interest", exact: true }).click();
    await form.getByRole("combobox", { name: "Condition" }).click();
    await page.getByRole("option", { name: "Greater than", exact: true }).click();
    await form.getByRole("textbox", { name: "Open interest ($)" }).fill("1");
    await form.getByRole("textbox", { name: "Message" }).fill("OI alert fired");
    await form.getByRole("button", { name: "Create alert" }).click();
    await expect(form).toBeHidden();
    await evaluateAlerts(page);

    const toasts = page.getByRole("region", { name: /^Notifications/ });
    await expect(toasts.getByText("BTC-PERP open interest went above $1")).toBeVisible({
      timeout: 15_000,
    });
    await expect(toasts.getByText("OI alert fired")).toBeVisible();

    // The API also refuses perpetual-only alerts on spot instruments directly.
    const refused = await page.request.post("/api/alerts", {
      headers: { origin: baseURL ?? "" },
      data: {
        instrument: "BTC-USDC",
        metric: "funding_rate",
        condition: "above",
        level: 0.01,
        frequency: "once",
      },
    });
    expect(refused.status()).toBe(400);
    expect((await refused.json()).error.code).toBe("unsupported_alert_metric");
  },
);
