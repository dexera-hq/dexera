/** Where the reader is on Intelligence: the overview or one module's full view, and the market
 *  every module follows. Both live in the address, so a link opens the same place. */
import { type InstrumentId, isOneOf } from "@dexera/api-client";
import {
  Calendar03Icon,
  Coins01Icon,
  Compass01Icon,
  DashboardSquare01Icon,
  News01Icon,
  Sun03Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import type { Route } from "next";
import { NEWS_MARKETS } from "@/lib/intelligence-view";
import { ROUTES } from "@/lib/routes";
import { MODULE_IDS, type ModuleId } from "./layout-model";

export const SECTIONS = ["overview", ...MODULE_IDS] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_LABELS = {
  overview: "Overview",
  news: "News",
  outlook: "Outlook",
  positioning: "Positioning",
  funding: "Funding",
  seasonality: "Seasonality",
  calendar: "Calendar",
} satisfies Record<Section, string>;

export const SECTION_ICONS = {
  overview: DashboardSquare01Icon,
  news: News01Icon,
  outlook: Compass01Icon,
  positioning: UserGroupIcon,
  funding: Coins01Icon,
  seasonality: Sun03Icon,
  calendar: Calendar03Icon,
} satisfies Record<Section, unknown>;

export type Place = {
  section: Section;
  /** The market every module follows; null follows them all. */
  market: InstrumentId | null;
};

/** The address's names for the section and the market. */
const VIEW = "view";
const MARKET = "market";

type Params = { get: (name: string) => string | null };

/** The place an address names; anything unknown is the overview, or every market. */
export function placeOf(params: Params): Place {
  const section = params.get(VIEW);
  const market = params.get(MARKET);
  return {
    section: isOneOf(SECTIONS, section) ? section : "overview",
    market: isOneOf(NEWS_MARKETS, market) ? market : null,
  };
}

/** The query that names a place, empty for the overview of every market. */
export function placeQuery(place: Place) {
  const query = new URLSearchParams();
  if (place.section !== "overview") query.set(VIEW, place.section);
  if (place.market) query.set(MARKET, place.market);
  return query;
}

/** The page's address for a place, a route of this app. */
export function placeHref(place: Place): Route {
  const query = placeQuery(place).toString();
  return `${ROUTES.intelligence}${query ? `?${query}` : ""}` as Route;
}
