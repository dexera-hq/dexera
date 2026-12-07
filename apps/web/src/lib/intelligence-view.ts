/** How the Intelligence page is set up: its tab, filters and rows, kept in a cookie. The day is
 *  not kept: the page opens on today. */
import {
  API_ENUMS,
  API_LIMITS,
  type InstrumentId,
  isOneOf,
  type NewsCategory,
} from "@dexera/api-client";
import { writePreference } from "./preference-cookie";

export const INTELLIGENCE_TABS = ["feed", "markets", "topics"] as const;
export type IntelligenceTab = (typeof INTELLIGENCE_TABS)[number];

/** Headlines with their topics and markets, or one line each to scan. */
export const ROW_STYLES = ["read", "scan"] as const;
export type RowStyle = (typeof ROW_STYLES)[number];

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
};

export const DEFAULT_INTELLIGENCE_VIEW: IntelligenceView = {
  tab: "feed",
  categories: [],
  markets: [],
  rows: "read",
  cards: [],
  hideQuiet: false,
};

const VERSION = "4";
const NONE = "_";

/** The known values of a comma separated list, each once. */
function listOf<Value extends string>(known: readonly Value[], value: string | undefined): Value[] {
  if (!value || value === NONE) return [];
  return [...new Set(value.split(","))].filter((item): item is Value => isOneOf(known, item));
}

const listed = (values: readonly string[]) => (values.length ? values.join(",") : NONE);

/** The view from the cookie's value; anything missing or malformed takes its default. */
export function parseIntelligenceView(value: string | undefined): IntelligenceView {
  const [version, tab, categories, markets, rows, cards, quiet] = (value ?? "").split("~");
  if (version !== VERSION) return DEFAULT_INTELLIGENCE_VIEW;
  const fallback = DEFAULT_INTELLIGENCE_VIEW;
  return {
    tab: isOneOf(INTELLIGENCE_TABS, tab) ? tab : fallback.tab,
    categories: listOf(API_ENUMS.NewsCategory, categories),
    markets: listOf(NEWS_MARKETS, markets),
    rows: isOneOf(ROW_STYLES, rows) ? rows : fallback.rows,
    cards: listOf(NEWS_MARKETS, cards),
    hideQuiet: quiet === "hide",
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
  ].join("~");
}

export function saveIntelligenceView(view: IntelligenceView) {
  writePreference("intelligence", serializeIntelligenceView(view));
}
