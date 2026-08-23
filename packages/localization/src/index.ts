import { supportedLocales, type Locale } from "@dexera/contracts";

export { supportedLocales, type Locale } from "@dexera/contracts";

export const defaultLocale: Locale = "en";

export function isLocale(value: unknown): value is Locale {
  return supportedLocales.includes(value as Locale);
}

export function normalizeLocale(value: unknown): Locale {
  if (typeof value !== "string") return defaultLocale;
  const language = value.trim().toLowerCase().split(/[-_]/u, 1)[0];
  return isLocale(language) ? language : defaultLocale;
}

export function preferredLocale(header: string | null | undefined): Locale {
  if (!header) return defaultLocale;

  const preferences = header
    .split(",")
    .map((entry, index) => {
      const [tag = "", ...parameters] = entry.trim().split(";");
      const qualityParameter = parameters.find((parameter) => parameter.trim().startsWith("q="));
      const quality = qualityParameter ? Number(qualityParameter.trim().slice(2)) : 1;
      return {
        index,
        locale: normalizeSupportedLocale(tag),
        quality: Number.isFinite(quality) ? Math.min(Math.max(quality, 0), 1) : 0,
      };
    })
    .filter((preference) => preference.locale && preference.quality > 0)
    .sort((left, right) => right.quality - left.quality || left.index - right.index);

  return preferences[0]?.locale ?? defaultLocale;
}

function normalizeSupportedLocale(value: string): Locale | null {
  const language = value.trim().toLowerCase().split(/[-_]/u, 1)[0];
  return isLocale(language) ? language : null;
}
