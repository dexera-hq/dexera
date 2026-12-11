import type { Page } from "@playwright/test";
import { expect, hydrated, PHONE, signUp, test } from "./fixtures";

const ROUTE = "**/api/market/logos/*";
const DRAWING =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M0 0h24v24H0z"/></svg>';

async function openSearch(page: Page) {
  await page.goto("/dashboard/terminal");
  await hydrated(page);
  await page.getByRole("button", { name: /^Market: BTC perpetual/ }).click();
  const search = page.getByRole("dialog", { name: "Market search" });
  await expect(search.getByRole("option", { name: /BTC-PERP/ })).toBeVisible();
  return (id: string) => search.getByRole("option", { name: id }).locator("[data-state]");
}

test(
  "a market shows the app's logo, the venue's, or its letters, in the same circle",
  PHONE,
  async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    await signUp(page.request, baseURL, "logos");
    const asked: string[] = [];
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route(ROUTE, async (route) => {
      const id = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
      asked.push(id);
      await answered;
      if (id === "ETH-USDC") await route.fulfill({ contentType: "image/svg+xml", body: DRAWING });
      else await route.fulfill({ status: 404, json: {} });
    });
    const logo = await openSearch(page);

    const carried = logo("BTC-PERP");
    await expect(carried).toHaveAttribute("data-state", "shown");
    await expect(carried).toHaveText("");

    // A skeleton holds the place until the venue's logo arrives; letters would say there is none.
    const venue = logo("ETH-USDC");
    await venue.scrollIntoViewIfNeeded();
    await expect(venue.locator("[skullet-bar]")).toBeVisible();
    await expect(venue).toHaveText("");
    const before = await venue.boundingBox();
    expect(before).toMatchObject({ width: 28, height: 28 });
    answer();
    await expect(venue).toHaveAttribute("data-state", "shown");
    await expect(venue).toHaveText("");
    expect(await venue.boundingBox()).toEqual(before);

    const none = logo("BTC-USDC");
    await none.scrollIntoViewIfNeeded();
    await expect(none).toHaveAttribute("data-state", "missing");
    await expect(none).toHaveText("BT");
    await expect(none).toHaveCSS("width", "28px");
    await expect(none).toHaveCSS("height", "28px");

    // Only the markets the app carries no logo for, and only through our own server.
    expect(asked.filter((id) => id.endsWith("-PERP"))).toEqual([]);
  },
);

test("a missing logo file leaves the letters, and nothing moves", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  await signUp(page.request, baseURL, "nologo");
  await page.route("**/assets/markets/*.svg", (route) => route.fulfill({ status: 404, body: "" }));
  await page.route(ROUTE, (route) => route.fulfill({ status: 503, json: {} }));
  const logo = await openSearch(page);
  for (const id of ["BTC-PERP", "ETH-PERP"]) {
    await expect(logo(id)).toHaveAttribute("data-state", "missing");
    await expect(logo(id)).toHaveText(id.slice(0, 2));
    await expect(logo(id)).toHaveCSS("width", "28px");
  }
});

test("the logo route is for signed-in people and names only markets", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const signedOut = await page.request.get("/api/market/logos/BTC-PERP");
  expect(signedOut.status()).toBe(401);
  expect(signedOut.headers()["cache-control"]).toBe("no-store");
  await signUp(page.request, baseURL, "lroute");
  await page.goto("/status");
  const answers = await page.evaluate(() =>
    Promise.all(
      // The simulated market has no logos.
      ["BTC-PERP", "nope", "..%2F..%2Fsecret"].map(async (id) => {
        const response = await fetch(`/api/market/logos/${id}`);
        return [response.status, response.headers.get("cache-control")];
      }),
    ),
  );
  for (const answer of answers) expect(answer).toEqual([404, "private, max-age=86400"]);
});
