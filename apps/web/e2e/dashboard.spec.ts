import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const localeCases = [
  {
    locale: "en-US",
    heading: "FX market context",
    designSystem: "Design system",
    table: "Deterministic FX market research fixtures",
    compact: "Compact",
    explorer: "Explorer",
    movers: "Movers",
    columns: "Columns",
    price: "Price",
    actions: "Actions for EUR/USD",
    inspect: "Inspect evidence",
    details: "Open details for EUR/USD",
    save: "Save screen",
    saved: "Screen saved",
    openNavigation: "Open navigation",
    navigation: "Dexera navigation",
  },
  {
    locale: "fr-FR",
    heading: "Contexte du marché FX",
    designSystem: "Système de conception",
    table: "Données de recherche FX déterministes",
    compact: "Compact",
    explorer: "Explorateur",
    movers: "Mouvements",
    columns: "Colonnes",
    price: "Prix",
    actions: "Actions pour EUR/USD",
    inspect: "Examiner les preuves",
    details: "Ouvrir les détails de EUR/USD",
    save: "Enregistrer l'écran",
    saved: "Écran enregistré",
    openNavigation: "Ouvrir la navigation",
    navigation: "Navigation Dexera",
  },
] as const;

const catalogCases = [
  {
    locale: "en-US",
    openDashboard: "Open dashboard",
    heading: "Instrument availability",
    table: "FX instrument availability catalog",
    unavailable: "Unavailable",
    supported: "Supported",
    policy: /fresh through 2 minutes.*delayed through 15 minutes/i,
    search: "Search instrument catalog",
    empty: "No pairs match these filters",
    sort: "Sort by Pair",
    uiSystem: "UI system",
    openNavigation: "Open navigation",
    navigation: "Dexera navigation",
    batchQuality: "Batch input is current and complete",
    batchCoverage: "1 of 1 covered",
    noFindings: "No validation findings were reported.",
  },
  {
    locale: "fr-FR",
    openDashboard: "Ouvrir le tableau de bord",
    heading: "Disponibilité des instruments",
    table: "Catalogue de disponibilité des instruments FX",
    unavailable: "Indisponibles",
    supported: "Pris en charge",
    policy: /fraîches jusqu'à 2 minutes.*retardées jusqu'à 15 minutes/i,
    search: "Rechercher dans le catalogue d'instruments",
    empty: "Aucune paire ne correspond à ces filtres",
    sort: "Trier par Paire",
    uiSystem: "Système d'interface",
    openNavigation: "Ouvrir la navigation",
    navigation: "Navigation Dexera",
    batchQuality: "Les données du lot sont actuelles et complètes",
    batchCoverage: "1 sur 1 couverts",
    noFindings: "Aucun constat de validation n'a été signalé.",
  },
] as const;

for (const copy of catalogCases) {
  test(`${copy.locale} catalog dashboard is truthful, searchable, sortable, and accessible`, async ({
    page,
  }, testInfo) => {
    await page.goto(`/${copy.locale}/`);
    const dashboardLink = page.getByRole("link", { name: copy.openDashboard });
    await expect(dashboardLink).toHaveAttribute("href", `/${copy.locale}/dashboard/`);
    await dashboardLink.click();
    await expect(page).toHaveURL(new RegExp(`/${copy.locale}/dashboard/$`));

    await expect(page.getByRole("heading", { name: copy.heading })).toBeVisible();
    const table = page.getByRole("table", { name: copy.table });
    await expect(table).toBeVisible();
    await expect(page.getByText(copy.policy)).toBeVisible();
    const batchQuality = page.getByRole("region", { name: copy.batchQuality });
    await expect(batchQuality).toBeVisible();
    await expect(batchQuality).toContainText(copy.batchCoverage);
    await expect(batchQuality).toContainText(copy.noFindings);

    if (testInfo.project.name === "mobile-chromium") {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
      const navigationButton = page.getByRole("button", { name: copy.openNavigation });
      await navigationButton.focus();
      await page.keyboard.press("Enter");
      const navigation = page.getByRole("dialog", { name: copy.navigation });
      await expect(navigation).toBeVisible();
      await expect(navigation.getByRole("link", { name: copy.uiSystem })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(navigationButton).toBeFocused();
    } else {
      await expect(page.getByRole("link", { name: copy.uiSystem })).toBeVisible();
    }

    const unavailableCard = page.locator("article").filter({ hasText: copy.unavailable });
    const supportedCard = page.locator("article").filter({ hasText: copy.supported });
    await expect(unavailableCard).toContainText("28");
    await expect(supportedCard).toContainText("0");
    await expect(table.locator('[data-availability="unavailable"]')).toHaveCount(6);
    await expect(table.locator('[data-availability="enabled"]')).toHaveCount(0);
    await expect(table.locator('[data-availability="intentionally_excluded"]')).toHaveCount(0);

    const pairHeader = table.getByRole("columnheader", { name: /pair|paire/i });
    const sortButton = table.getByRole("button", { name: copy.sort });
    await expect(pairHeader).toHaveAttribute("aria-sort", "ascending");
    await sortButton.focus();
    await page.keyboard.press("Enter");
    await expect(pairHeader).toHaveAttribute("aria-sort", "descending");

    const search = page.getByRole("searchbox", { name: copy.search });
    await search.fill("NO/SUCH");
    await expect(page.getByRole("status")).toContainText(copy.empty);
    await search.clear();
    await expect(table).toBeVisible();

    const accessibility = await new AxeBuilder({ page }).analyze();
    expect(accessibility.violations).toEqual([]);
  });
}

test("catalog dashboard honors reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/en-US/dashboard/");
  const table = page.getByRole("table", { name: "FX instrument availability catalog" });
  await expect(table).toBeVisible();
  const duration = await page
    .getByRole("combobox", { name: "Language" })
    .evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(Number.parseFloat(duration)).toBeLessThanOrEqual(0.00001);
});

for (const copy of localeCases) {
  test(`${copy.locale} keyboard research flow and accessibility`, async ({ page }, testInfo) => {
    await page.goto(`/${copy.locale}/ui/`);

    await expect(page.locator("html")).toHaveAttribute("lang", copy.locale);
    await expect(page.getByRole("heading", { name: copy.heading })).toBeVisible();
    await expect(page.getByText(copy.designSystem, { exact: true })).toBeVisible();
    await expect(page.getByRole("table", { name: copy.table })).toBeVisible();

    const compactSwitch = page.getByRole("switch", { name: copy.compact });
    const dataGrid = page.locator('[data-pattern="data-grid"]');
    await expect(compactSwitch).toBeChecked();
    await compactSwitch.click();
    await expect(dataGrid).toHaveAttribute("data-density", "comfortable");
    await compactSwitch.click();
    await expect(dataGrid).toHaveAttribute("data-density", "compact");

    const explorerTab = page.getByRole("tab", { name: copy.explorer });
    await explorerTab.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab", { name: copy.movers })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");

    const columnsButton = page.getByRole("button", { name: copy.columns });
    await columnsButton.click();
    const priceColumn = page.getByRole("menuitemcheckbox", { name: copy.price });
    await priceColumn.click();
    await expect(page.getByRole("columnheader", { name: copy.price })).toBeHidden();
    await priceColumn.click();
    await page.keyboard.press("Escape");
    await expect(columnsButton).toBeFocused();

    const euroActions = page.getByRole("button", { name: copy.actions });
    await euroActions.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: copy.inspect })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(euroActions).toBeFocused();

    const euroRow = page.getByLabel(copy.details);
    await euroRow.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "EUR/USD" })).toBeVisible();
    await expect(
      page.getByText(copy.locale === "fr-FR" ? /Faiblesse générale/ : /Broad dollar/),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(euroRow).toBeFocused();

    const saveButton = page.getByRole("button", { name: copy.save });
    await saveButton.focus();
    await page.keyboard.press("Enter");
    const savedToast = page.getByText(copy.saved);
    await expect(savedToast).toBeVisible();
    await expect(page.locator('[data-slot="toast-content"]')).toHaveCSS("opacity", "1");

    const localizedTimes = page.locator('time[data-time-zone="Europe/Paris"]');
    await expect(localizedTimes.first()).toContainText("10:30");

    if (testInfo.project.name === "mobile-chromium") {
      const navigationButton = page.getByRole("button", { name: copy.openNavigation });
      await navigationButton.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog", { name: copy.navigation })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(navigationButton).toBeFocused();
    }

    const accessibility = await new AxeBuilder({ page }).analyze();
    expect(accessibility.violations).toEqual([]);
  });
}

test("locale switching preserves URL state and restores the explicit preference", async ({
  page,
}) => {
  await page.goto("/en-US/ui/?view=movers#research");
  const selector = page.getByRole("combobox", { name: "Language" });
  await selector.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("option", { name: "Français (France)" }).click();

  await expect(page).toHaveURL(/\/fr-FR\/ui\/\?view=movers#research$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr-FR");
  await expect(page.getByRole("heading", { name: "Contexte du marché FX" })).toBeVisible();
  await expect
    .poll(async () => page.context().cookies())
    .toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "dexera_locale", value: "fr-FR" })]),
    );

  await page.goto("/");
  await expect(page).toHaveURL(/\/fr-FR\/$/);
  await expect(page.getByRole("heading", { name: "Espace de travail Dexera" })).toBeVisible();
});

test.describe("browser locale negotiation", () => {
  test.use({ locale: "fr-CA" });

  test("root language negotiation and unsupported locale 404 are stable", async ({ page }) => {
    await page.goto("/?source=browser");
    await expect(page).toHaveURL(/\/fr-FR\/\?source=browser$/);

    const response = await page.goto("/de-DE/ui/");
    expect(response?.status()).toBe(404);
  });
});

test("reduced motion preference is honored", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/en-US/ui/");
  const metric = page.getByRole("article").first();
  await expect(metric).toBeVisible();
  const duration = await metric.evaluate((element) => getComputedStyle(element).animationDuration);
  expect(Number.parseFloat(duration)).toBeLessThanOrEqual(0.00001);
});
