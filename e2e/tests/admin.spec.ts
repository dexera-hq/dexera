import { readFile } from "node:fs/promises";

import { apiOrigin, expect, test, webOrigin } from "../fixtures";

test("an administrator mutates and refreshes the waitlist", async ({ browser, records }) => {
  const admin = await records.users.create({ name: "E2E Admin", role: "admin" });
  const target = await records.waitlist.createEntry({ email: records.email("admin-target") });
  const storageState = await records.users.signIn(admin);
  const context = await browser.newContext({ storageState });
  const page = await context.newPage();
  let waitlistLoads = 0;
  page.on("response", (response) => {
    if (response.request().method() === "POST" && response.url().endsWith("/admin/waitlist")) {
      waitlistLoads += 1;
    }
  });

  try {
    const rejected = await context.request.post(`${apiOrigin}/admin/waitlist/${target.id}/reject`, {
      headers: {
        origin: "https://attacker.example",
        "sec-fetch-site": "cross-site",
      },
    });
    expect(rejected.status()).toBe(403);
    await expect(rejected.json()).resolves.toEqual({ error: "forbidden" });
    await expect.poll(() => records.waitlist.status(target.id)).toBe("waiting");

    await page.goto("/en/app/admin");
    const row = page.getByRole("row").filter({ hasText: target.email });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Public waitlist");
    expect(waitlistLoads).toBeGreaterThanOrEqual(1);

    await row.getByRole("checkbox", { name: "Select row 1" }).check();
    const bulkActions = page.getByRole("toolbar", { name: "Bulk actions" });
    await expect(bulkActions).toContainText("1 selected");
    await bulkActions.getByRole("button", { name: "Clear selection" }).click();
    await expect(bulkActions).toBeHidden();

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("dexera-waitlist.csv");
    const downloadPath = await download.path();
    if (!downloadPath) throw new Error("Waitlist export did not produce a local download");
    const csv = await readFile(downloadPath, "utf8");
    expect(csv).toContain('"name","email","joined_at","status","source","access_state","locale"');
    expect(csv).toContain(`"${target.email}"`);
    expect(csv).toContain('"public_waitlist"');

    await page.getByRole("button", { name: `Reject: ${target.email}` }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(`Reject for ${target.email}?`);
    await dialog.getByRole("button", { name: "Reject" }).click();

    await expect(page.getByText("Waitlist updated")).toBeVisible();
    await expect.poll(() => waitlistLoads).toBeGreaterThanOrEqual(2);
    await expect(row).toContainText("Rejected");
    await expect.poll(() => records.waitlist.status(target.id)).toBe("rejected");
    await expect(page).toHaveURL(`${webOrigin}/en/app/admin`);
  } finally {
    await context.close();
  }
});

test("an administrator pages through filtered waitlist records", async ({ browser, records }) => {
  const admin = await records.users.create({ name: "Pagination Admin", role: "admin" });
  const seedEmail = records.email("pagination");
  const [localPart, domain] = seedEmail.split("@");
  if (!localPart || !domain) throw new Error("Unable to build pagination fixtures");

  for (let index = 0; index < 26; index += 1) {
    await records.waitlist.createEntry({
      email: `${localPart}-${String(index).padStart(2, "0")}@${domain}`,
    });
  }

  const context = await browser.newContext({ storageState: await records.users.signIn(admin) });
  const page = await context.newPage();

  try {
    await page.goto("/en/app/admin");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("textbox", { name: "Search waitlist" }).fill(localPart);

    await expect(page.getByText("Showing 1–25 of 26")).toBeVisible();
    await page.getByRole("button", { name: "Page 2" }).click();
    await expect(page.getByText("Showing 26–26 of 26")).toBeVisible();
    await expect(page.getByRole("button", { name: "Page 2" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  } finally {
    await context.close();
  }
});
