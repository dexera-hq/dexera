import { expect, test, webOrigin } from "../fixtures";

for (const scenario of [
  { browserLocale: "en-US", locale: "en", heading: "Know what moves. Before it moves." },
  {
    browserLocale: "fr-FR",
    locale: "fr",
    heading: "Anticipez les mouvements. Avant qu’ils ne se produisent.",
  },
] as const) {
  test(`${scenario.locale} landing redirect and metadata`, async ({ browser }) => {
    const context = await browser.newContext({ locale: scenario.browserLocale });
    const page = await context.newPage();
    try {
      await page.goto("/");
      await expect(page).toHaveURL(new RegExp(`${webOrigin}/${scenario.locale}/?$`, "u"));
      await expect(page.locator("html")).toHaveAttribute("lang", scenario.locale);
      await expect(page.getByRole("heading", { level: 1, name: scenario.heading })).toBeVisible();
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        "href",
        `${webOrigin}/${scenario.locale}`,
      );
    } finally {
      await context.close();
    }
  });
}
