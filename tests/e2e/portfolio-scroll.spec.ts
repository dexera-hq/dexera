import type { Page } from "@playwright/test";
import { expect, fitsViewport, PHONE, signUp } from "./fixtures";
import { test } from "./portfolio-fixture";

async function expectScrollEnd(page: Page) {
  await expect
    .poll(() =>
      page.getByRole("main").evaluate((main) => {
        const content = main.parentElement!;
        content.scrollTop = content.scrollHeight;
        window.scrollTo(0, document.documentElement.scrollHeight);
        const lastSection = main.querySelector(":scope > section:last-of-type")!;
        const padding = Number.parseFloat(getComputedStyle(main).paddingBottom);
        return {
          // Wide layouts scroll inside the dashboard; mobile scrolls the document.
          documentFits:
            window.innerWidth <= 900 ||
            document.documentElement.scrollHeight === window.innerHeight,
          contentFits: content.scrollHeight <= Math.ceil(main.getBoundingClientRect().height),
          endsAtContent: Math.abs(main.getBoundingClientRect().bottom - window.innerHeight) <= 1,
          lastSectionReachesBottom:
            Math.abs(window.innerHeight - lastSection.getBoundingClientRect().bottom - padding) <=
            1,
        };
      }),
    )
    .toEqual({
      documentFits: true,
      contentFits: true,
      endsAtContent: true,
      lastSectionReachesBottom: true,
    });
  expect(await fitsViewport(page)).toBe(true);
}

for (const width of [390, 768, 1024, 1440]) {
  test(
    `portfolio scrolling stops at its last section at ${width}px after resizing and filtering`,
    {
      // Each width is its own test; the phone repeats only the phone width.
      tag: width === 390 ? PHONE.tag : [],
    },
    async ({ page, baseURL }, testInfo) => {
      await signUp(page.request, baseURL, "pscroll");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/dashboard/portfolio");
      await expect(page.getByRole("table", { name: "Closed trades" })).toBeVisible();
      await page.getByRole("checkbox", { name: "Compare", exact: true }).check();
      await page.setViewportSize({ width, height: 900 });
      for (const period of ["All time", "7 days", "30 days"]) {
        await page.getByRole("button", { name: period, exact: true }).click();
        await expectScrollEnd(page);
      }
      await page.getByRole("searchbox", { name: "Search trades" }).fill("unknown asset");
      await expect(page.getByRole("heading", { name: "No matching trades" })).toBeVisible();
      await expectScrollEnd(page);
      await page.getByRole("button", { name: "Clear filters", exact: true }).first().click();
      await expectScrollEnd(page);
      // The sidebar collapse control exists only in the wide dashboard layout.
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
      await expectScrollEnd(page);
      await page.setViewportSize({
        width: testInfo.project.name.startsWith("mobile") ? 390 : 1440,
        height: 900,
      });
      await expectScrollEnd(page);
      await testInfo.attach("portfolio-scroll-end", {
        body: await page.screenshot({ animations: "disabled" }),
        contentType: "image/png",
      });
    },
  );
}
