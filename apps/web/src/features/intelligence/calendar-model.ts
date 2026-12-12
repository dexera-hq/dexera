/** Economic calendar formatting, date-range calculation, country metadata and search helpers. */
import type {
  CalendarEvent,
  CalendarQuery,
  CountryCurrency,
  EconomicMultiplier,
  EconomicPrint,
  EconomicRelease,
  EconomicSector,
  EventImportance,
  InstrumentId,
} from "@dexera/api-client";
import { type CalendarPrefs, DEFAULT_CALENDAR, MAJOR_ECONOMIES } from "@/lib/intelligence-view";
import { addDays, startOfDay, startOfWeek } from "@/lib/time";
import { eventLabel } from "./context-labels";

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

/** The same values, in any order. */
const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item) => b.includes(item));

/** True when the filters or search narrow the calendar beyond how it opens. */
export function calendarFiltered(prefs: CalendarPrefs, search: string): boolean {
  return (
    !sameSet(prefs.countries, DEFAULT_CALENDAR.countries) ||
    !sameSet(prefs.importance, DEFAULT_CALENDAR.importance) ||
    !sameSet(prefs.sectors, DEFAULT_CALENDAR.sectors) ||
    prefs.crypto !== DEFAULT_CALENDAR.crypto ||
    search.trim().length > 0
  );
}

/** The filters as the calendar opens, leaving its view and range alone. */
export const defaultFilters = (): Pick<
  CalendarPrefs,
  "countries" | "importance" | "sectors" | "crypto"
> => ({
  countries: [...DEFAULT_CALENDAR.countries],
  importance: [...DEFAULT_CALENDAR.importance],
  sectors: [...DEFAULT_CALENDAR.sectors],
  crypto: DEFAULT_CALENDAR.crypto,
});

/** The API query for the calendar from `start` to `end` under `prefs`. A list that picks every
 *  value is left out, since the API reads a missing list as all of them. */
export function calendarRequest(prefs: CalendarPrefs, start: Date, end: Date): CalendarQuery {
  const list = (values: readonly string[]) => (values.length ? values.join(",") : undefined);
  const countries = list(prefs.countries);
  const importance =
    prefs.importance.length < IMPORTANCE_ORDER.length ? list(prefs.importance) : undefined;
  const sectors = list(prefs.sectors);
  return {
    start_ms: start.getTime(),
    end_ms: end.getTime(),
    ...(countries ? { countries } : {}),
    ...(importance ? { importance } : {}),
    ...(sectors ? { sectors } : {}),
    include_crypto: prefs.crypto,
  };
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

/** The week the table lists around `day`, Monday to Monday. */
export function calendarWeek(day: Date): { start: Date; end: Date } {
  const start = startOfWeek(day);
  return { start, end: addDays(start, 7) };
}

const MULTIPLIER_SUFFIX = {
  none: "",
  thousands: "K",
  millions: "M",
  billions: "B",
  trillions: "T",
} satisfies Record<EconomicMultiplier, string>;

/** What a release shows for a figure it does not have. */
export const NO_FIGURE = "—";

/** How a release's figures are written: their unit, magnitude and precision. */
export type FigureFormat = Pick<EconomicRelease, "unit" | "multiplier" | "digits">;

/** What a surprise is read against: the figures' format, and the release's topic and title. */
export type ReleaseContext = FigureFormat & Pick<EconomicRelease, "sector" | "title">;

/** The figures one print carries, shared by a release and each of its past prints. */
type PrintFigures = Pick<
  EconomicPrint,
  "actual" | "forecast" | "previous" | "revised_previous" | "surprise"
>;

/** Formats an economic figure with its unit, magnitude multiplier and precision. */
export function formatEconomicValue(
  value: number | null | undefined,
  { unit, multiplier, digits }: FigureFormat,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NO_FIGURE;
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

/** How a print's actual compares with its forecast, read the way its topic reads: hotter for
 *  inflation, softer jobs for unemployment, stronger for activity. */
export function formatSurprise(
  { actual, forecast, surprise }: Pick<PrintFigures, "actual" | "forecast" | "surprise">,
  context: ReleaseContext,
): string | null {
  if (actual == null || forecast == null || !surprise) return null;
  if (surprise === "inline") return "In line with forecast";
  const above = surprise === "above";
  const formatted = formatEconomicValue(Math.abs(actual - forecast), context);
  const signed = above ? `+${formatted}` : `-${formatted}`;
  if (context.sector === "prices" || INFLATION_TITLE.test(context.title)) {
    return above ? `Hotter than forecast (${signed})` : `Cooler than forecast (${signed})`;
  }
  if (UNEMPLOYMENT_TITLE.test(context.title)) {
    return above
      ? `Above forecast (${signed}) · softer jobs`
      : `Below forecast (${signed}) · tighter jobs`;
  }
  if (ACTIVITY_SECTORS.has(context.sector)) {
    return above ? `Stronger than forecast (${signed})` : `Softer than forecast (${signed})`;
  }
  return above ? `${signed} above forecast` : `${signed} below forecast`;
}

/** A print's figures as shown. The previous figure is the revised one when there is one, and
 *  `unrevised` keeps the figure it replaced. */
export type PrintText = {
  actual: string;
  forecast: string;
  previous: string;
  /** The previous figure before its revision, or null when it was not revised. */
  unrevised: string | null;
  surprise: string | null;
};

/** A release's or past print's figures written out in the release's format. */
export function printText(print: PrintFigures, context: ReleaseContext): PrintText {
  const revised = print.revised_previous != null && print.previous != null;
  return {
    actual: formatEconomicValue(print.actual, context),
    forecast: formatEconomicValue(print.forecast, context),
    previous: formatEconomicValue(print.revised_previous ?? print.previous, context),
    unrevised: revised ? formatEconomicValue(print.previous, context) : null,
    surprise: formatSurprise(print, context),
  };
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

/** The region crypto schedules stand under, as both their country and currency. */
export const CRYPTO_REGION = "CRYPTO";

/** Where an event comes from, as a country and its currency. */
export type EventRegion = { currency: string; country: string };

const CRYPTO: EventRegion = { currency: CRYPTO_REGION, country: CRYPTO_REGION };
const US: EventRegion = { currency: "USD", country: "US" };

/** Currency/region badge for any calendar event (economic or built-in). */
export function eventRegion(event: CalendarEvent): EventRegion {
  if (event.economic) {
    return { currency: event.economic.currency, country: event.economic.country };
  }
  switch (event.kind) {
    case "rate_decision":
      if (event.bank === "ecb") return { currency: "EUR", country: "EU" };
      if (event.bank === "boj") return { currency: "JPY", country: "JP" };
      return US;
    case "inflation":
    case "jobs":
    case "economic_release":
      return US;
    case "positioning_release":
    case "options_expiry":
    case "futures_expiry":
      return CRYPTO;
  }
}

export const isCrypto = (region: EventRegion) => region.country === CRYPTO_REGION;

/** "Crypto", or the country's name. */
export const regionName = (region: EventRegion) =>
  isCrypto(region) ? "Crypto" : countryName(region.country);

/** Events by the start of the viewer's day they fall on, each day in the events' order. */
export function eventsByDay(events: readonly CalendarEvent[]): Map<number, CalendarEvent[]> {
  const days = new Map<number, CalendarEvent[]>();
  for (const event of events) {
    const key = startOfDay(new Date(event.at_ms)).getTime();
    const list = days.get(key);
    if (list) list.push(event);
    else days.set(key, [event]);
  }
  return days;
}

/** The events on the viewer's day `day`. */
export function eventsOn(events: readonly CalendarEvent[], day: Date): CalendarEvent[] {
  const start = startOfDay(day);
  const end = addDays(start, 1).getTime();
  return events.filter((event) => event.at_ms >= start.getTime() && event.at_ms < end);
}

/** "1 event", "3 events". */
export const eventCount = (count: number) => `${count} ${count === 1 ? "event" : "events"}`;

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

/** The events that usually move `market`, or every event. */
export const moving = (events: readonly CalendarEvent[], market: InstrumentId | null) =>
  market ? events.filter((event) => event.markets.includes(market)) : events;

/** The events the calendar lists: those that move `market` and match the search. */
export function narrow(
  events: readonly CalendarEvent[],
  market: InstrumentId | null,
  search: string,
): readonly CalendarEvent[] {
  const scoped = moving(events, market);
  return search.trim() ? scoped.filter((event) => eventMatchesSearch(event, search)) : scoped;
}
