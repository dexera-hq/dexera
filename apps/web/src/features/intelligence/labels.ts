/** How Intelligence names what the API sends. Presentation only. */
import type {
  ImpactChannel,
  ImpactDirection,
  ImpactHorizon,
  ImpactStrength,
  InstrumentId,
  NewsCategory,
} from "@dexera/api-client";

export const CATEGORY_LABELS = {
  central_banks: "Central banks",
  macro: "Macro",
  crypto: "Crypto",
  regulation: "Regulation",
  commodities: "Commodities",
  equities: "Equities",
  forex: "Forex",
  geopolitics: "Geopolitics",
  technical: "Technical",
} satisfies Record<NewsCategory, string>;

export const DIRECTION_LABELS = {
  up: "Leans up",
  down: "Leans down",
  mixed: "Mixed",
  unclear: "Unclear",
} satisfies Record<ImpactDirection, string>;

export const STRENGTH_LABELS = {
  low: "Low",
  medium: "Medium",
  high: "High",
} satisfies Record<ImpactStrength, string>;

export const HORIZON_LABELS = {
  intraday: "Intraday",
  days: "Days",
  weeks: "Weeks",
} satisfies Record<ImpactHorizon, string>;

export const CHANNEL_LABELS = {
  mention: "Named in the story",
  monetary_policy: "Through rate expectations",
  risk_sentiment: "Through risk appetite",
} satisfies Record<ImpactChannel, string>;

/** "BTC" for "BTC-PERP"; Intelligence tracks perpetuals only. */
export const symbolOf = (instrument: InstrumentId) => instrument.replace(/-PERP$/, "");

/** "1 story", "3 stories". */
export const storyCount = (count: number) => `${count} ${count === 1 ? "story" : "stories"}`;

/** Which way a figure points: a story count's balance, a net position, an average return. It
 *  colors the figure and names it. */
export type Side = Extract<ImpactDirection, "up" | "down">;

/** The side `value` points to; none at zero or without a value. */
export const sideOf = (value: number | null | undefined): Side | undefined =>
  value == null || value === 0 ? undefined : value > 0 ? "up" : "down";

/** The side of a direction that points one way; none for mixed or unclear. */
export const sideOfDirection = (direction: ImpactDirection | undefined): Side | undefined =>
  direction === "up" || direction === "down" ? direction : undefined;
