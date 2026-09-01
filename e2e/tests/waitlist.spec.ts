import { apiOrigin, expect, providerOrigin, test, waitForTurnstile } from "../fixtures";

test("joins the waitlist through the live Worker", async ({ page, records }) => {
  await page.request.post(`${providerOrigin}/__test/reset`);
  const email = records.email("join");
  const response = await page.goto("/en");
  expect(response?.headers()["content-security-policy"]).toContain(
    `connect-src 'self' ${apiOrigin} https://challenges.cloudflare.com`,
  );
  expect(response?.headers()["x-frame-options"]).toBe("DENY");
  await page.getByLabel("Work email").fill(email);
  await waitForTurnstile(page);
  await page.getByRole("button", { name: "JOIN WAITLIST" }).click();

  await expect(page.getByRole("status")).toContainText("You’re on the list. Check your inbox.");
  await expect
    .poll(() => records.waitlist.find(email))
    .toMatchObject({
      email,
      locale: "en",
      status: "waiting",
    });
  await expect
    .poll(async () => {
      const response = await page.request.get(`${providerOrigin}/__test/stats`);
      return response.json();
    })
    .toMatchObject({ requestCount: 1, uniqueDeliveries: 1 });
});

test("shows a visible error when a waitlist request fails", async ({ page, records }) => {
  await page.route(`${apiOrigin}/waitlist`, async (route) => {
    await route.fulfill({
      body: JSON.stringify({ error: "request_failed" }),
      contentType: "application/json",
      status: 500,
    });
  });
  await page.goto("/en");
  await page.getByLabel("Work email").fill(records.email("failure"));
  await waitForTurnstile(page);
  await page.getByRole("button", { name: "JOIN WAITLIST" }).click();

  await expect(page.getByRole("alert")).toContainText("Something went wrong. Please try again.");
});
