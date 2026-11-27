import { expect, fitsViewport, hydrated, PHONE, test } from "./fixtures";

test(
  "the waitlist landing page plays its background and stores nothing",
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
    let sent = false;
    page.on("request", (request) => {
      if (request.method() !== "GET") sent = true;
    });
    await email.fill("person@example.com");
    await join.click();
    await expect(page.getByRole("status")).toHaveText(
      "Thanks. Sign-ups open soon, so we haven't saved your email yet.",
    );
    expect(sent, "The waitlist sends nothing").toBe(false);
    expect(new URL(page.url()).search, "The address never enters the URL").toBe("");
    expect(await fitsViewport(page), "Page fits the viewport").toBe(true);
    await testInfo.attach("landing", { body: await page.screenshot(), contentType: "image/png" });
  },
);
