import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("keyboard research flow, focus restoration, and accessibility", async ({ page }, testInfo) => {
  await page.goto("/ui/");

  await expect(page.getByRole("heading", { name: "FX market context" })).toBeVisible();
  await expect(page.getByText("Design system", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Deterministic FX market research fixtures" }),
  ).toBeVisible();
  await expect(page.getByText("UI system preview", { exact: true })).toHaveCount(0);
  await expect(page.getByText("v1 fixture", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Fixture data", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Prices are decimal strings/)).toHaveCount(0);

  const compactSwitch = page.getByRole("switch", { name: "Compact" });
  const dataGrid = page.locator('[data-pattern="data-grid"]');
  await expect(compactSwitch).toBeChecked();
  await expect(dataGrid).toHaveAttribute("data-density", "compact");
  await compactSwitch.click();
  await expect(compactSwitch).not.toBeChecked();
  await expect(dataGrid).toHaveAttribute("data-density", "comfortable");
  await compactSwitch.click();
  await expect(dataGrid).toHaveAttribute("data-density", "compact");

  const explorerTab = page.getByRole("tab", { name: "Explorer" });
  await explorerTab.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Movers" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(explorerTab).toHaveAttribute("aria-selected", "true");

  const columnsButton = page.getByRole("button", { name: "Columns" });
  await columnsButton.click();
  const priceColumn = page.getByRole("menuitemcheckbox", { name: "Price" });
  await expect(priceColumn).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("menuitemcheckbox", { name: "Freshness" })).toHaveCount(0);
  await priceColumn.click();
  await expect(page.getByRole("columnheader", { name: "Price" })).toBeHidden();
  await priceColumn.click();
  await expect(page.getByRole("columnheader", { name: "Price" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(columnsButton).toBeFocused();

  const euroActions = page.getByRole("button", { name: "Actions for EUR/USD" });
  await euroActions.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Inspect evidence" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(euroActions).toBeFocused();

  const euroRow = page.locator('[aria-label="Open details for EUR/USD"]');
  await euroRow.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "EUR/USD" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "EUR/USD" })).toBeHidden();
  await expect(euroRow).toBeFocused();

  const saveButton = page.getByRole("button", { name: "Save screen" });
  await saveButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Screen saved")).toBeVisible();
  await expect(page.locator('[data-slot="toast-content"]')).toHaveCSS("opacity", "1");

  if (testInfo.project.name === "mobile-chromium") {
    const navigationButton = page.getByRole("button", { name: "Open navigation" });
    await navigationButton.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Dexera navigation" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(navigationButton).toBeFocused();
  }

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
});

test("reduced motion preference is honored", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/ui/");

  const reduced = await page.evaluate(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  expect(reduced).toBe(true);

  const metric = page.getByRole("article").first();
  await expect(metric).toBeVisible();
  const duration = await metric.evaluate((element) => getComputedStyle(element).animationDuration);
  expect(Number.parseFloat(duration)).toBeLessThanOrEqual(0.00001);
});

test("the product entry keeps the UI showcase on its own route", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Dexera workspace" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "FX market context" })).toHaveCount(0);

  const uiLink = page.getByRole("link", { name: "Open UI system" });
  await expect(uiLink).toHaveAttribute("href", "/ui/");
  await uiLink.click();

  await expect(page).toHaveURL(/\/ui\/$/);
  await expect(page.getByRole("heading", { name: "FX market context" })).toBeVisible();
  await expect(page.getByText("Design system", { exact: true })).toBeVisible();
});
