/** How the Intelligence page is set up: its tab, filters and layout, kept in a cookie. */
import {
  API_ENUMS,
  API_LIMITS,
  type InstrumentId,
  isOneOf,
  type NewsCategory,
  type NewsSourceId,
  type NewsWindow,
} from "@dexera/api-client";
import { writePreference } from "./preference-cookie";

export const INTELLIGENCE_TABS = ["feed", "markets", "topics", "sources"] as const;
export type IntelligenceTab = (typeof INTELLIGENCE_TABS)[number];

export const DENSITIES = ["comfortable", "compact"] as const;
export type Density = (typeof DENSITIES)[number];

/** The markets the API reads news for, in its order. */
export const NEWS_MARKETS: readonly InstrumentId[] = API_LIMITS.news_markets;

export type IntelligenceView = {
  tab: IntelligenceTab;
  /** How far back every tab looks. */
  window: NewsWindow;
  category: NewsCategory | null;
  market: InstrumentId | null;
  source: NewsSourceId | null;
  density: Density;
};

export const DEFAULT_INTELLIGENCE_VIEW: IntelligenceView = {
  tab: "feed",
  window: "day",
  category: null,
  market: null,
  source: null,
  density: "comfortable",
};

const VERSION = "1";
const NONE = "_";

/** The view from the cookie's value; anything missing or malformed takes its default. */
export function parseIntelligenceView(value: string | undefined): IntelligenceView {
  const [version, tab, window, category, market, source, density] = (value ?? "").split("~");
  if (version !== VERSION) return DEFAULT_INTELLIGENCE_VIEW;
  const fallback = DEFAULT_INTELLIGENCE_VIEW;
  return {
    tab: isOneOf(INTELLIGENCE_TABS, tab) ? tab : fallback.tab,
    window: isOneOf(API_ENUMS.NewsWindow, window) ? window : fallback.window,
    category: isOneOf(API_ENUMS.NewsCategory, category) ? category : null,
    market: isOneOf(NEWS_MARKETS, market) ? market : null,
    source: isOneOf(API_ENUMS.NewsSourceId, source) ? source : null,
    density: isOneOf(DENSITIES, density) ? density : fallback.density,
  };
}

/** The cookie's value for `view`; `parseIntelligenceView` reads it back. */
export function serializeIntelligenceView(view: IntelligenceView): string {
  return [
    VERSION,
    view.tab,
    view.window,
    view.category ?? NONE,
    view.market ?? NONE,
    view.source ?? NONE,
    view.density,
  ].join("~");
}

export function saveIntelligenceView(view: IntelligenceView) {
  writePreference("intelligence", serializeIntelligenceView(view));
}
