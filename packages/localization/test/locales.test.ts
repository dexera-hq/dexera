import { describe, expect, it } from "vitest";

import { defaultLocale, normalizeLocale, preferredLocale, supportedLocales } from "../src";

describe("locales", () => {
  it("exposes only English and French", () => {
    expect(supportedLocales).toEqual(["en", "fr"]);
    expect(defaultLocale).toBe("en");
  });

  it("normalizes regional and malformed values", () => {
    expect(normalizeLocale("fr-CA")).toBe("fr");
    expect(normalizeLocale("EN_us")).toBe("en");
    expect(normalizeLocale("de-DE")).toBe("en");
    expect(normalizeLocale(null)).toBe("en");
  });

  it("honors quality weights and falls back to English", () => {
    expect(preferredLocale("en;q=0.4, fr-FR;q=0.9")).toBe("fr");
    expect(preferredLocale("de-DE, fr;q=0.5")).toBe("fr");
    expect(preferredLocale("fr;q=0, de;q=1")).toBe("en");
    expect(preferredLocale(undefined)).toBe("en");
  });
});
