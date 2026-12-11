/** The Intelligence page's preferences, kept in a cookie: the news filters and rows, the news view,
 *  the outlook's quiet markets and the futures picked. The section and the market followed live in
 *  the address, the overview's layout in this browser, and the day is not kept: the page opens on
 *  today. */
import {
  API_ENUMS,
  API_LIMITS,
  type CotMarket,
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

/** The markets the API reads news for, in its order. */
export const NEWS_MARKETS: readonly InstrumentId[] = API_LIMITS.news_markets;

/** The market a module that shows one market at a time shows when none is followed. */
export const DEFAULT_MARKET: InstrumentId = API_LIMITS.news_markets[0];

/** The market followed, or the default one. */
export const marketOrDefault = (market: InstrumentId | null) => market ?? DEFAULT_MARKET;

export type IntelligenceView = {
  /** Stories in any of these topics; none is every topic. */
  categories: NewsCategory[];
  rows: RowStyle;
  news: NewsView;
  /** The outlook hides markets without stories. */
  hideQuiet: boolean;
  /** The futures market Positioning opens when the market followed has none. */
  futures: CotMarket;
};

export const DEFAULT_INTELLIGENCE_VIEW: IntelligenceView = {
  categories: [],
  rows: "scan",
  news: "stories",
  hideQuiet: false,
  futures: "bitcoin",
};

const VERSION = "9";
const NONE = "_";

/** The known values of a comma separated list, each once. */
function listOf<Value extends string>(known: readonly Value[], value: string | undefined): Value[] {
  if (!value || value === NONE) return [];
  return [...new Set(value.split(","))].filter((item): item is Value => isOneOf(known, item));
}

const listed = (values: readonly string[]) => (values.length ? values.join(",") : NONE);

/** The view from the cookie's value; anything missing or malformed takes its default. */
export function parseIntelligenceView(value: string | undefined): IntelligenceView {
  const [version, categories, rows, news, quiet, futures] = (value ?? "").split("~");
  if (version !== VERSION) return DEFAULT_INTELLIGENCE_VIEW;
  const fallback = DEFAULT_INTELLIGENCE_VIEW;
  return {
    categories: listOf(API_ENUMS.NewsCategory, categories),
    rows: isOneOf(ROW_STYLES, rows) ? rows : fallback.rows,
    news: isOneOf(NEWS_VIEWS, news) ? news : fallback.news,
    hideQuiet: quiet === "hide",
    futures: isOneOf(API_ENUMS.CotMarket, futures) ? futures : fallback.futures,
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
  ].join("~");
}

export function saveIntelligenceView(view: IntelligenceView) {
  writePreference("intelligence", serializeIntelligenceView(view));
}
