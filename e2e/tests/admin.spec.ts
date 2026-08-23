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
    expect(waitlistLoads).toBeGreaterThanOrEqual(1);

    await page.getByRole("button", { name: `Open actions for ${target.email}` }).click();
    await page.getByRole("menuitem", { name: "Reject" }).click();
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
