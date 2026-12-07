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
  category: NewsCategory | null;
  market: InstrumentId | null;
  rows: RowStyle;
};

export const DEFAULT_INTELLIGENCE_VIEW: IntelligenceView = {
  tab: "feed",
  category: null,
  market: null,
  rows: "read",
};

const VERSION = "2";
const NONE = "_";

/** The view from the cookie's value; anything missing or malformed takes its default. */
export function parseIntelligenceView(value: string | undefined): IntelligenceView {
  const [version, tab, category, market, rows] = (value ?? "").split("~");
  if (version !== VERSION) return DEFAULT_INTELLIGENCE_VIEW;
  const fallback = DEFAULT_INTELLIGENCE_VIEW;
  return {
    tab: isOneOf(INTELLIGENCE_TABS, tab) ? tab : fallback.tab,
    category: isOneOf(API_ENUMS.NewsCategory, category) ? category : null,
    market: isOneOf(NEWS_MARKETS, market) ? market : null,
    rows: isOneOf(ROW_STYLES, rows) ? rows : fallback.rows,
  };
}

/** The cookie's value for `view`; `parseIntelligenceView` reads it back. */
export function serializeIntelligenceView(view: IntelligenceView): string {
  return [VERSION, view.tab, view.category ?? NONE, view.market ?? NONE, view.rows].join("~");
}

export function saveIntelligenceView(view: IntelligenceView) {
  writePreference("intelligence", serializeIntelligenceView(view));
}
