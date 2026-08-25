import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";

async function requestedVideos(page: Page, route = "/en") {
  const videos: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(".mp4")) videos.push(new URL(request.url()).pathname);
  });
  await page.goto(route);
  return videos;
}

test("landing clients request only the selected responsive video", async ({ browser }) => {
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const desktopPage = await desktop.newPage();
  try {
    const videos = await requestedVideos(desktopPage);
    await expect(desktopPage.locator("video")).toHaveAttribute("src", "/media/dexera-seedance.mp4");
    await expect.poll(() => videos).toContain("/media/dexera-seedance.mp4");
    expect(videos).not.toContain("/media/dexera-seedance-portrait.mp4");
  } finally {
    await desktop.close();
  }

  const compact = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const compactPage = await compact.newPage();
  try {
    const videos = await requestedVideos(compactPage);
    await expect(compactPage.locator("video")).toHaveAttribute(
      "src",
      "/media/dexera-seedance-portrait.mp4",
    );
    await expect.poll(() => videos).toContain("/media/dexera-seedance-portrait.mp4");
    expect(videos).not.toContain("/media/dexera-seedance.mp4");
  } finally {
    await compact.close();
  }

  const reduced = await browser.newContext({
    reducedMotion: "reduce",
    viewport: { width: 1280, height: 800 },
  });
  const reducedPage = await reduced.newPage();
  try {
    const videos = await requestedVideos(reducedPage);
    await expect(reducedPage.locator("picture img")).toBeVisible();
    await reducedPage.waitForTimeout(500);
    expect(videos).toEqual([]);
    await expect(reducedPage.locator("video")).toHaveCount(0);
  } finally {
    await reduced.close();
  }
});
