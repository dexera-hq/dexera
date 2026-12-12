import type { Page } from "@playwright/test";
import { expect, fitsViewport, hydrated, PHONE, test } from "./fixtures";

/** Submits the landing form against a waitlist route that answers `status` with `error`. */
async function joinRefused(page: Page, status: number, error: Record<string, unknown>) {
  await page.route("**/api/waitlist", (route) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error }) }),
  );
  await page.goto("/");
  await hydrated(page);
  const email = page.getByRole("textbox", { name: "Email" });
  await email.fill("person@example.com");
  await page.getByRole("button", { name: "Join the waitlist" }).click();
  return email;
}

test("the waitlist says when storage is out and keeps the address", PHONE, async ({ page }) => {
  const message = "The waitlist is unavailable right now. Try again later.";
  const email = await joinRefused(page, 503, { code: "unavailable", message });
  await expect(page.locator("form [role='status']")).toHaveText(message);
  await expect(email).toHaveValue("person@example.com");
});

test("the waitlist counts down a reached limit and keeps the address", PHONE, async ({ page }) => {
  const message = "Too many sign-ups from your network.";
  const email = await joinRefused(page, 429, {
    code: "rate_limited",
    message,
    retry_after_seconds: 120,
  });
  await expect(page.locator("form [role='status']")).toContainText(message);
  await expect(email).toHaveValue("person@example.com");
});

test(
  "the waitlist landing page plays its background and joins the waitlist",
  PHONE,
  async ({ page }, testInfo) => {
    const reduced = testInfo.project.name.startsWith("mobile");
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: "Trade on-chain with a clearer view" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    await expect(page.locator("img[src='/media/waitlist-poster.webp']")).toHaveCount(1);
    await hydrated(page);

    const video = page.locator("video");
    if (reduced) {
      await expect(video, "Reduced motion keeps the still image").toHaveCount(0);
    } else {
      await expect(video).toHaveAttribute("data-playing", "true");
      const state = await video.evaluate((element: HTMLVideoElement) => ({
        loop: element.loop,
        muted: element.muted,
        duration: Math.round(element.duration),
      }));
      // The file plays forward then backward, so a native loop reverses smoothly.
      expect(state).toEqual({ loop: true, muted: true, duration: 12 });
    }

    const email = page.getByRole("textbox", { name: "Email" });
    await expect(email).toHaveAttribute("placeholder", "name@example.com");
    const join = page.getByRole("button", { name: "Join the waitlist" });
    await join.click();
    await expect(page.getByText("Enter your email address.").first()).toBeVisible();
    await expect(
      page.getByText("We keep your email only to tell you when Dexera opens."),
    ).toBeVisible();
    const joined = "You're on the list. We'll email you when Dexera opens.";
    const status = page.locator("form [role='status']");
    await email.fill("person@example.com");
    await join.click();
    await expect(status).toHaveText(joined);
    // An address that is already listed gets the same answer.
    await join.click();
    await expect(status).toHaveText(joined);
    await expect(email, "What was typed stays in the field").toHaveValue("person@example.com");
    expect(new URL(page.url()).search, "The address never enters the URL").toBe("");
    expect(await fitsViewport(page), "Page fits the viewport").toBe(true);
    await testInfo.attach("landing", { body: await page.screenshot(), contentType: "image/png" });
  },
);
