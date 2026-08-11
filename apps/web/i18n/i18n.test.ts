import { afterEach, describe, expect, it, vi } from "vitest";

import { fixture, fxRows } from "@/components/patterns/fx-explorer-data";
import {
  getRouteAlternates,
  isLocale,
  localeRegistry,
  locales,
  localizePath,
  publicRoutes,
  replacePathLocale,
} from "@/i18n/config";
import {
  compareDecimalStrings,
  formatDateTime,
  formatDecimal,
  formatPercent,
  isNegativeDecimal,
} from "@/i18n/format";
import enMessages from "@/i18n/messages/en-US.json";
import frMessages from "@/i18n/messages/fr-FR.json";
import { messageCatalogs } from "@/i18n/messages";
import { buildPageMetadata } from "@/i18n/metadata";
import { getPublicOrigin, validatePublicOrigin } from "@/i18n/origin";

afterEach(() => {
  vi.unstubAllEnvs();
});

function structure(value: unknown): unknown {
  if (typeof value === "string") {
    return "string";
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, structure(child)]),
    );
  }
  return typeof value;
}

describe("locale registry and catalogs", () => {
  it("accepts only configured locales and builds stable localized paths", () => {
    expect(isLocale("en-US")).toBe(true);
    expect(isLocale("fr-FR")).toBe(true);
    expect(isLocale("en-us")).toBe(false);
    expect(isLocale("de-DE")).toBe(false);
    expect(localizePath("fr-FR", "/ui/")).toBe("/fr-FR/ui/");
    expect(localizePath("en-US", "/dashboard/")).toBe("/en-US/dashboard/");
    expect(replacePathLocale("/en-US/ui/", "fr-FR")).toBe("/fr-FR/ui/");
    expect(() => replacePathLocale("/ui/", "fr-FR")).toThrow("not localized");
  });

  it("keeps every catalog key and node type structurally compatible", () => {
    expect(new Set(Object.keys(messageCatalogs))).toEqual(new Set(locales));
    for (const locale of locales) {
      expect(structure(messageCatalogs[locale])).toEqual(structure(enMessages));
    }
  });

  it("derives every route alternate and Open Graph locale from the registry", () => {
    vi.stubEnv("DEXERA_PUBLIC_ORIGIN", "https://dexera.invalid");

    for (const route of publicRoutes) {
      expect(Object.keys(getRouteAlternates(route.id))).toEqual([...locales, "x-default"]);
    }
    for (const locale of locales) {
      expect(
        buildPageMetadata({
          locale,
          routeId: "dashboard",
          title: "Catalog",
          description: "Catalog",
        }),
      ).toMatchObject({
        openGraph: {
          alternateLocale: localeRegistry
            .filter((candidate) => candidate.id !== locale)
            .map((candidate) => candidate.openGraph),
        },
      });
    }
  });

  it("keeps source fixtures immutable while localizing their display summaries", () => {
    const firstRow = fxRows[0];
    expect(firstRow?.driver).toBe(fixture.rows[0]?.driver);
    expect(enMessages.ui.fixtureSummaries.EUR_USD.driver).toBe(fixture.rows[0]?.driver);
    expect(frMessages.ui.fixtureSummaries.EUR_USD.driver).not.toBe(fixture.rows[0]?.driver);
    expect(firstRow?.instrument).toBe("EUR/USD");
    expect(fixture.source_id).toBe("fixture:licensed-safe:synthetic-fx-v1");
  });
});

describe("deterministic locale formatting", () => {
  it("formats arbitrary-precision decimals without converting them to numbers", () => {
    const precise = "12345678901234567890.123456789";
    expect(formatDecimal("en-US", precise)).toBe(precise);
    expect(formatDecimal("fr-FR", precise)).toBe("12345678901234567890,123456789");
    expect(compareDecimalStrings("99999999999999999999.2", "99999999999999999999.11")).toBe(1);
    expect(compareDecimalStrings("-0.71", "0.62")).toBe(-1);
    expect(isNegativeDecimal("-0.00")).toBe(false);
    expect(() => formatDecimal("en-US", "1e3")).toThrow("Invalid decimal string");
  });

  it("formats percentages and canonical UTC timestamps per locale", () => {
    expect(formatPercent("en-US", "-0.71")).toBe("-0.71%");
    expect(formatPercent("fr-FR", "-0.71")).toContain("-0,71");
    expect(formatDateTime("en-US", fixture.observed_at, "UTC")).toContain("Aug");
    expect(formatDateTime("fr-FR", fixture.observed_at, "UTC")).toContain("août");
    expect(() => formatDateTime("en-US", "not-a-date", "UTC")).toThrow("canonical UTC");
  });
});

describe("public origin validation", () => {
  it("accepts only credential-free HTTP(S) origins", () => {
    expect(validatePublicOrigin("https://dexera.invalid").origin).toBe("https://dexera.invalid");
    expect(() => validatePublicOrigin(undefined)).toThrow("required");
    expect(() => validatePublicOrigin("ftp://dexera.invalid")).toThrow("credential-free HTTP(S)");
    expect(() => validatePublicOrigin("https://dexera.invalid/path")).toThrow(
      "credential-free HTTP(S)",
    );
    expect(() => validatePublicOrigin("https://user@dexera.invalid")).toThrow(
      "credential-free HTTP(S)",
    );
  });

  it("uses a local metadata origin in development while production remains strict", () => {
    vi.stubEnv("DEXERA_PUBLIC_ORIGIN", "");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("PORT", "39876");
    expect(getPublicOrigin().origin).toBe("http://localhost:39876");

    vi.stubEnv("NODE_ENV", "production");
    expect(() => getPublicOrigin()).toThrow("required for a production build");
  });
});
