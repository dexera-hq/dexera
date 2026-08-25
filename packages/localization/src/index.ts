import { localeSchema, type Locale } from "@dexera/contracts";

export { supportedLocales, type Locale } from "@dexera/contracts";

export const defaultLocale: Locale = "en";

function baseLanguage(value: string) {
  // SAFETY: String.prototype.split always returns at least one element, including for empty input.
  return value.trim().toLowerCase().split(/[-_]/u, 1)[0]!;
}

export function isLocale(value: string): value is Locale {
  return localeSchema.safeParse(value).success;
}

export function normalizeLocale(value: string | null | undefined): Locale {
  if (!value) return defaultLocale;
  const language = baseLanguage(value);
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
  const language = baseLanguage(value);
  return isLocale(language) ? language : null;
}
