/** How the Intelligence page is set up: its tab, filters, rows and chosen markets, kept in a
 *  cookie. The day is not kept: the page opens on today. */
import {
  API_ENUMS,
  API_LIMITS,
  type CotMarket,
  type EconomicSector,
  type EventImportance,
  type InstrumentId,
  isOneOf,
  type NewsCategory,
} from "@dexera/api-client";
import { writePreference } from "./preference-cookie";

export const INTELLIGENCE_TABS = [
  "feed",
  "markets",
  "topics",
  "positioning",
  "funding",
  "seasonality",
  "calendar",
] as const;
export type IntelligenceTab = (typeof INTELLIGENCE_TABS)[number];

/** Headlines with their topics and markets, or one line each to scan. */
export const ROW_STYLES = ["read", "scan"] as const;
export type RowStyle = (typeof ROW_STYLES)[number];

/** How the Calendar tab displays events: dense table or 6-week month grid. */
export const CALENDAR_VIEWS = ["table", "month"] as const;
export type CalendarViewMode = (typeof CALENDAR_VIEWS)[number];

/** Quick date spans for the economic calendar table. */
export const CALENDAR_RANGES = [
  "yesterday",
  "today",
  "tomorrow",
  "this_week",
  "next_week",
  "day",
] as const;
export type CalendarRange = (typeof CALENDAR_RANGES)[number];

/** Major economies selected by default so the economic calendar opens with high signal. */
export const MAJOR_ECONOMIES = [
  "US",
  "EU",
  "DE",
  "FR",
  "GB",
  "JP",
  "CN",
  "CH",
  "CA",
  "AU",
  "NZ",
] as const;

const COUNTRY_CODE = /^[A-Z]{2}$/;

/** The markets the API reads news for, in its order. */
export const NEWS_MARKETS: readonly InstrumentId[] = API_LIMITS.news_markets;

export type IntelligenceView = {
  tab: IntelligenceTab;
  /** Stories in any of these topics; none is every topic. */
  categories: NewsCategory[];
  /** Stories that may move any of these markets; none is every market. */
  markets: InstrumentId[];
  rows: RowStyle;
  /** The Markets tab's cards: these markets only; none is every one. */
  cards: InstrumentId[];
  /** The Markets tab hides markets without stories. */
  hideQuiet: boolean;
  /** The futures market the Positioning tab opens. */
  futures: CotMarket;
  /** The market the Seasonality tab opens. */
  seasonal: InstrumentId;
  /** The market the Funding tab opens. */
  funded: InstrumentId;
  /** Table or 6-week month grid on the Calendar tab. */
  calendarView: CalendarViewMode;
  /** Active quick range preset on the Calendar table. */
  calendarRange: CalendarRange;
  /** ISO2 countries filtered on the Calendar tab; empty means all countries. */
  calendarCountries: string[];
  /** Importance levels filtered on the Calendar tab; empty means all levels. */
  calendarImportance: EventImportance[];
  /** Macro sectors filtered on the Calendar tab; empty means all sectors. */
  calendarSectors: EconomicSector[];
  /** Whether Dexera's crypto options/futures expiries and positioning releases are shown. */
  calendarCrypto: boolean;
};

export const DEFAULT_INTELLIGENCE_VIEW: IntelligenceView = {
  tab: "feed",
  categories: [],
  markets: [],
  rows: "scan",
  cards: [],
  hideQuiet: false,
  futures: "bitcoin",
  seasonal: NEWS_MARKETS[0]!,
  funded: NEWS_MARKETS[0]!,
  calendarView: "table",
  calendarRange: "this_week",
  calendarCountries: [...MAJOR_ECONOMIES],
  calendarImportance: ["medium", "high"],
  calendarSectors: [],
  calendarCrypto: true,
};

const VERSION = "9";
const NONE = "_";

/** The known values of a comma separated list, each once. */
function listOf<Value extends string>(known: readonly Value[], value: string | undefined): Value[] {
  if (!value || value === NONE) return [];
  return [...new Set(value.split(","))].filter((item): item is Value => isOneOf(known, item));
}

function countryList(value: string | undefined): string[] {
  if (!value || value === NONE) return [];
  return [...new Set(value.split(",").map((code) => code.toUpperCase()))]
    .filter((code) => COUNTRY_CODE.test(code))
    .slice(0, 60);
}

const listed = (values: readonly string[]) => (values.length ? values.join(",") : NONE);

/** The view from the cookie's value; anything missing or malformed takes its default. */
export function parseIntelligenceView(value: string | undefined): IntelligenceView {
  const [
    version,
    tab,
    categories,
    markets,
    rows,
    cards,
    quiet,
    futures,
    seasonal,
    funded,
    calendarView,
    calendarRange,
    calendarCountries,
    calendarImportance,
    calendarSectors,
    calendarCrypto,
  ] = (value ?? "").split("~");
  if (version !== VERSION) return DEFAULT_INTELLIGENCE_VIEW;
  const fallback = DEFAULT_INTELLIGENCE_VIEW;
  return {
    tab: isOneOf(INTELLIGENCE_TABS, tab) ? tab : fallback.tab,
    categories: listOf(API_ENUMS.NewsCategory, categories),
    markets: listOf(NEWS_MARKETS, markets),
    rows: isOneOf(ROW_STYLES, rows) ? rows : fallback.rows,
    cards: listOf(NEWS_MARKETS, cards),
    hideQuiet: quiet === "hide",
    futures: isOneOf(API_ENUMS.CotMarket, futures) ? futures : fallback.futures,
    seasonal: isOneOf(NEWS_MARKETS, seasonal) ? seasonal : fallback.seasonal,
    funded: isOneOf(NEWS_MARKETS, funded) ? funded : fallback.funded,
    calendarView: isOneOf(CALENDAR_VIEWS, calendarView) ? calendarView : fallback.calendarView,
    calendarRange: isOneOf(CALENDAR_RANGES, calendarRange) ? calendarRange : fallback.calendarRange,
    calendarCountries: countryList(calendarCountries),
    calendarImportance: listOf(API_ENUMS.EventImportance, calendarImportance),
    calendarSectors: listOf(API_ENUMS.EconomicSector, calendarSectors),
    calendarCrypto: calendarCrypto !== "no",
  };
}

/** The cookie's value for `view`; `parseIntelligenceView` reads it back. */
export function serializeIntelligenceView(view: IntelligenceView): string {
  return [
    VERSION,
    view.tab,
    listed(view.categories),
    listed(view.markets),
    view.rows,
    listed(view.cards),
    view.hideQuiet ? "hide" : "show",
    view.futures,
    view.seasonal,
    view.funded,
    view.calendarView,
    view.calendarRange,
    listed(view.calendarCountries),
    listed(view.calendarImportance),
    listed(view.calendarSectors),
    view.calendarCrypto ? "yes" : "no",
  ].join("~");
}

export function saveIntelligenceView(view: IntelligenceView) {
  writePreference("intelligence", serializeIntelligenceView(view));
}
