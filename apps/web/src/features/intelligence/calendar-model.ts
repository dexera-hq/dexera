/** Economic calendar formatting, date-range calculation, country metadata and search helpers. */
import type {
  CalendarEvent,
  CountryCurrency,
  EconomicMultiplier,
  EconomicSector,
  EconomicSurprise,
  EconomicUnit,
  EventImportance,
} from "@dexera/api-client";
import { type CalendarRange, MAJOR_ECONOMIES } from "@/lib/intelligence-view";
import { addDays, startOfDay, startOfWeek } from "@/lib/time";
import { eventLabel } from "./context-labels";

export const RANGE_LABELS = {
  yesterday: "Yesterday",
  today: "Today",
  tomorrow: "Tomorrow",
  this_week: "This week",
  next_week: "Next week",
} satisfies Record<Exclude<CalendarRange, "day">, string>;

export const SECTOR_LABELS = {
  prices: "Inflation & prices",
  jobs: "Employment",
  money: "Central banks",
  gdp: "GDP & growth",
  business: "Business & PMI",
  consumer: "Consumer",
  housing: "Housing",
  trade: "Trade",
  government: "Government",
  market: "Markets & auctions",
  crypto: "Crypto schedules",
  other: "Other",
} satisfies Record<EconomicSector, string>;

export const IMPORTANCE_ORDER: readonly EventImportance[] = ["high", "medium", "low"];

export const IMPORTANCE_SHORT = {
  high: "High",
  medium: "Medium",
  low: "Low",
} satisfies Record<EventImportance, string>;

export const COUNTRY_NAMES: Record<string, string> = {
  AE: "United Arab Emirates",
  AR: "Argentina",
  AT: "Austria",
  AU: "Australia",
  BE: "Belgium",
  BG: "Bulgaria",
  BH: "Bahrain",
  BR: "Brazil",
  CA: "Canada",
  CH: "Switzerland",
  CL: "Chile",
  CN: "China",
  CO: "Colombia",
  CY: "Cyprus",
  CZ: "Czech Republic",
  DE: "Germany",
  DK: "Denmark",
  EC: "Ecuador",
  EE: "Estonia",
  EG: "Egypt",
  ES: "Spain",
  EU: "Euro Area",
  FI: "Finland",
  FR: "France",
  GB: "United Kingdom",
  GE: "Georgia",
  GR: "Greece",
  HK: "Hong Kong",
  HR: "Croatia",
  HU: "Hungary",
  ID: "Indonesia",
  IE: "Ireland",
  IL: "Israel",
  IN: "India",
  IS: "Iceland",
  IT: "Italy",
  JP: "Japan",
  KE: "Kenya",
  KR: "South Korea",
  KW: "Kuwait",
  KZ: "Kazakhstan",
  LT: "Lithuania",
  LU: "Luxembourg",
  LV: "Latvia",
  MA: "Morocco",
  MT: "Malta",
  MX: "Mexico",
  MY: "Malaysia",
  NG: "Nigeria",
  NL: "Netherlands",
  NO: "Norway",
  NZ: "New Zealand",
  OM: "Oman",
  PE: "Peru",
  PH: "Philippines",
  PK: "Pakistan",
  PL: "Poland",
  PT: "Portugal",
  QA: "Qatar",
  RO: "Romania",
  RS: "Serbia",
  RU: "Russia",
  SA: "Saudi Arabia",
  SE: "Sweden",
  SG: "Singapore",
  SI: "Slovenia",
  SK: "Slovakia",
  TH: "Thailand",
  TR: "Turkey",
  TW: "Taiwan",
  UA: "Ukraine",
  US: "United States",
  UY: "Uruguay",
  VN: "Vietnam",
  ZA: "South Africa",
};

/** Default countries shown in the filter menu before the first API response arrives. */
export const DEFAULT_COUNTRIES: readonly CountryCurrency[] = [
  { country: "US", currency: "USD" },
  { country: "EU", currency: "EUR" },
  { country: "DE", currency: "EUR" },
  { country: "FR", currency: "EUR" },
  { country: "GB", currency: "GBP" },
  { country: "JP", currency: "JPY" },
  { country: "CN", currency: "CNY" },
  { country: "CH", currency: "CHF" },
  { country: "CA", currency: "CAD" },
  { country: "AU", currency: "AUD" },
  { country: "NZ", currency: "NZD" },
];

export const countryName = (code: string) => COUNTRY_NAMES[code] ?? code;

/** Static 4:3 SVG flag path for a carried ISO country code (plus EU), or null if uncarried. */
export function flagSrc(country: string): string | null {
  const code = country.toUpperCase();
  return Object.hasOwn(COUNTRY_NAMES, code) ? `/assets/flags/${code.toLowerCase()}.svg` : null;
}

/** True when `selected` matches the Major Economies preset exactly. */
export function isMajorPreset(selected: readonly string[]): boolean {
  if (selected.length !== MAJOR_ECONOMIES.length) return false;
  return MAJOR_ECONOMIES.every((code) => selected.includes(code));
}

/** Merges server-reported countries with the default major economies, major first. */
export function availableCountries(reported: readonly CountryCurrency[]): CountryCurrency[] {
  const seen = new Map<string, CountryCurrency>();
  for (const item of DEFAULT_COUNTRIES) seen.set(item.country, item);
  for (const item of reported) seen.set(item.country, item);
  const majorSet = new Set<string>(MAJOR_ECONOMIES);
  return [...seen.values()].sort((a, b) => {
    const aMajor = majorSet.has(a.country);
    const bMajor = majorSet.has(b.country);
    if (aMajor !== bMajor) return aMajor ? -1 : 1;
    if (aMajor) {
      return (
        MAJOR_ECONOMIES.indexOf(a.country as (typeof MAJOR_ECONOMIES)[number]) -
        MAJOR_ECONOMIES.indexOf(b.country as (typeof MAJOR_ECONOMIES)[number])
      );
    }
    return countryName(a.country).localeCompare(countryName(b.country));
  });
}

/** Start (inclusive) and end (exclusive) dates for a quick range preset or a picked day. */
export function calendarSpan(
  range: CalendarRange,
  day: Date,
  today: Date,
): { start: Date; end: Date } {
  const base = startOfDay(today);
  switch (range) {
    case "yesterday": {
      const start = addDays(base, -1);
      return { start, end: base };
    }
    case "today":
      return { start: base, end: addDays(base, 1) };
    case "tomorrow": {
      const start = addDays(base, 1);
      return { start, end: addDays(start, 1) };
    }
    case "this_week": {
      const start = startOfWeek(base);
      return { start, end: addDays(start, 7) };
    }
    case "next_week": {
      const start = addDays(startOfWeek(base), 7);
      return { start, end: addDays(start, 7) };
    }
    case "day": {
      const start = startOfDay(day);
      return { start, end: addDays(start, 1) };
    }
  }
}

const MULTIPLIER_SUFFIX = {
  none: "",
  thousands: "K",
  millions: "M",
  billions: "B",
  trillions: "T",
} satisfies Record<EconomicMultiplier, string>;

/** Formats an economic figure with its unit, magnitude multiplier and precision. */
export function formatEconomicValue(
  value: number | null | undefined,
  unit: EconomicUnit,
  multiplier: EconomicMultiplier,
  digits: number,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const precision = Math.max(0, Math.min(6, digits));
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  const num = abs.toLocaleString(undefined, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
  const suffix = MULTIPLIER_SUFFIX[multiplier];
  switch (unit) {
    case "percent":
      return `${sign}${num}%`;
    case "usd":
      return `${sign}$${num}${suffix}`;
    case "barrel":
      return `${sign}${num}${suffix} bbl`;
    case "cubic_feet":
      return `${sign}${num}${suffix} cf`;
    case "currency":
    case "job":
    case "people":
    case "none":
      return `${sign}${num}${suffix}`;
  }
}

const INFLATION_TITLE = /\b(cpi|pce|ppi|hicp)\b|inflation|consumer price|producer price/i;
const UNEMPLOYMENT_TITLE = /unemployment|jobless|claimant/i;
const ACTIVITY_SECTORS = new Set<EconomicSector>([
  "gdp",
  "jobs",
  "business",
  "consumer",
  "housing",
]);

/** Human-readable, context-aware comparison between actual and forecast for tooltips and details. */
export function formatSurprise(
  actual: number | null | undefined,
  forecast: number | null | undefined,
  unit: EconomicUnit,
  multiplier: EconomicMultiplier,
  digits: number,
  surprise: EconomicSurprise | null | undefined,
  context?: { sector: EconomicSector; title: string },
): string | null {
  if (actual == null || forecast == null || !surprise) return null;
  if (surprise === "inline") return "In line with forecast";
  const diff = actual - forecast;
  const formatted = formatEconomicValue(Math.abs(diff), unit, multiplier, digits);
  const signed = surprise === "above" ? `+${formatted}` : `-${formatted}`;
  if (context) {
    if (context.sector === "prices" || INFLATION_TITLE.test(context.title)) {
      return surprise === "above"
        ? `Hotter than forecast (${signed})`
        : `Cooler than forecast (${signed})`;
    }
    if (UNEMPLOYMENT_TITLE.test(context.title)) {
      return surprise === "above"
        ? `Above forecast (${signed}) · softer jobs`
        : `Below forecast (${signed}) · tighter jobs`;
    }
    if (ACTIVITY_SECTORS.has(context.sector)) {
      return surprise === "above"
        ? `Stronger than forecast (${signed})`
        : `Softer than forecast (${signed})`;
    }
  }
  return surprise === "above" ? `${signed} above forecast` : `${signed} below forecast`;
}

const periodMonth = new Intl.DateTimeFormat(undefined, {
  month: "short",
  timeZone: "UTC",
});
const periodMonthYear = new Intl.DateTimeFormat(undefined, {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** Formats the reference period of a release in UTC (`Nov` or `Nov 2026`). */
export function formatPeriod(periodMs: number | null | undefined, withYear = false): string | null {
  if (periodMs == null) return null;
  return (withYear ? periodMonthYear : periodMonth).format(periodMs);
}

/** Currency/region badge for any calendar event (economic or built-in). */
export function eventRegion(event: CalendarEvent): { currency: string; country: string } {
  if (event.economic) {
    return { currency: event.economic.currency, country: event.economic.country };
  }
  switch (event.kind) {
    case "rate_decision":
      if (event.bank === "ecb") return { currency: "EUR", country: "EU" };
      if (event.bank === "boj") return { currency: "JPY", country: "JP" };
      return { currency: "USD", country: "US" };
    case "inflation":
    case "jobs":
      return { currency: "USD", country: "US" };
    case "positioning_release":
    case "options_expiry":
    case "futures_expiry":
      return { currency: "CRYPTO", country: "CRYPTO" };
    case "economic_release":
      return { currency: "USD", country: "US" };
  }
}

/** Instant client-side search across title, country, currency and sector. */
export function eventMatchesSearch(event: CalendarEvent, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;
  const label = eventLabel(event).toLowerCase();
  if (label.includes(query)) return true;
  const region = eventRegion(event);
  if (region.currency.toLowerCase().includes(query)) return true;
  if (region.country.toLowerCase().includes(query)) return true;
  if (countryName(region.country).toLowerCase().includes(query)) return true;
  if (event.economic && SECTOR_LABELS[event.economic.sector].toLowerCase().includes(query))
    return true;
  return false;
}
