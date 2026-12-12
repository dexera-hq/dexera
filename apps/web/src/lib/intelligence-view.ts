/** The Intelligence page's preferences, kept in a cookie: the news filters and rows, the news view,
 *  the outlook's quiet markets, the futures picked, and the economic calendar filters. The section
 *  and the market followed live in the address, the overview's layout in this browser, and the day
 *  is not kept: the page opens on today. */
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

/** Headlines with their topics and markets, or one line each to scan. */
export const ROW_STYLES = ["read", "scan"] as const;
export type RowStyle = (typeof ROW_STYLES)[number];

/** The news as a list of stories, or as a map of topics by hour. */
export const NEWS_VIEWS = ["stories", "topics"] as const;
export type NewsView = (typeof NEWS_VIEWS)[number];

/** How the Calendar section displays events: dense table or 6-week month grid. */
export const CALENDAR_VIEWS = ["table", "month"] as const;
export type CalendarViewMode = (typeof CALENDAR_VIEWS)[number];

/** What the economic calendar table lists: the picked day, or the whole week around it. */
export const CALENDAR_RANGES = ["day", "week"] as const;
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

/** The market a module that shows one market at a time shows when none is followed. */
export const DEFAULT_MARKET: InstrumentId = API_LIMITS.news_markets[0]!;

/** The market followed, or the default one. */
export const marketOrDefault = (market: InstrumentId | null) => market ?? DEFAULT_MARKET;

/** The economic calendar's view and filters. An empty list means every value. */
export type CalendarPrefs = {
  /** Table or 6-week month grid. */
  view: CalendarViewMode;
  /** What the table lists around the picked day. */
  range: CalendarRange;
  /** ISO2 countries; empty means all countries. */
  countries: string[];
  /** Importance levels; empty means all levels. */
  importance: EventImportance[];
  /** Macro sectors; empty means all sectors. */
  sectors: EconomicSector[];
  /** Whether Dexera's crypto options/futures expiries and positioning releases are shown. */
  crypto: boolean;
};

/** The calendar as it opens: the week, major economies, medium and high impact. */
export const DEFAULT_CALENDAR: Readonly<CalendarPrefs> = {
  view: "table",
  range: "week",
  countries: [...MAJOR_ECONOMIES],
  importance: ["high", "medium"],
  sectors: [],
  crypto: true,
};

export type IntelligenceView = {
  /** Stories in any of these topics; none is every topic. */
  categories: NewsCategory[];
  rows: RowStyle;
  news: NewsView;
  /** The outlook hides markets without stories. */
  hideQuiet: boolean;
  /** The futures market Positioning opens when the market followed has none. */
  futures: CotMarket;
  /** The economic calendar's view and filters. */
  calendar: CalendarPrefs;
};

export const DEFAULT_INTELLIGENCE_VIEW: IntelligenceView = {
  categories: [],
  rows: "scan",
  news: "stories",
  hideQuiet: false,
  futures: "bitcoin",
  calendar: DEFAULT_CALENDAR,
};

const VERSION = "10";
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
    categories,
    rows,
    news,
    quiet,
    futures,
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
    categories: listOf(API_ENUMS.NewsCategory, categories),
    rows: isOneOf(ROW_STYLES, rows) ? rows : fallback.rows,
    news: isOneOf(NEWS_VIEWS, news) ? news : fallback.news,
    hideQuiet: quiet === "hide",
    futures: isOneOf(API_ENUMS.CotMarket, futures) ? futures : fallback.futures,
    calendar: {
      view: isOneOf(CALENDAR_VIEWS, calendarView) ? calendarView : fallback.calendar.view,
      range: isOneOf(CALENDAR_RANGES, calendarRange) ? calendarRange : fallback.calendar.range,
      countries: countryList(calendarCountries),
      importance: listOf(API_ENUMS.EventImportance, calendarImportance),
      sectors: listOf(API_ENUMS.EconomicSector, calendarSectors),
      crypto: calendarCrypto !== "no",
    },
  };
}

/** The cookie's value for `view`; `parseIntelligenceView` reads it back. */
export function serializeIntelligenceView(view: IntelligenceView): string {
  return [
    VERSION,
    listed(view.categories),
    view.rows,
    view.news,
    view.hideQuiet ? "hide" : "show",
    view.futures,
    view.calendar.view,
    view.calendar.range,
    listed(view.calendar.countries),
    listed(view.calendar.importance),
    listed(view.calendar.sectors),
    view.calendar.crypto ? "yes" : "no",
  ].join("~");
}

/** A change to the view: any of its fields, and any of the calendar's. */
export type IntelligenceViewPatch = Partial<Omit<IntelligenceView, "calendar">> & {
  calendar?: Partial<CalendarPrefs>;
};

/** `view` with `patch` applied, the calendar's fields merged into its own. */
export function patchIntelligenceView(
  view: IntelligenceView,
  { calendar, ...rest }: IntelligenceViewPatch,
): IntelligenceView {
  return {
    ...view,
    ...rest,
    calendar: calendar ? { ...view.calendar, ...calendar } : view.calendar,
  };
}

export function saveIntelligenceView(view: IntelligenceView) {
  writePreference("intelligence", serializeIntelligenceView(view));
}
