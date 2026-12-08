/** How Intelligence names what the API sends. Presentation only. */
import type {
  ImpactChannel,
  ImpactDirection,
  ImpactHorizon,
  ImpactStrength,
  InstrumentId,
  NewsCategory,
} from "@dexera/api-client";

export const CATEGORY_LABELS: Record<NewsCategory, string> = {
  central_banks: "Central banks",
  macro: "Macro",
  crypto: "Crypto",
  regulation: "Regulation",
  commodities: "Commodities",
  equities: "Equities",
  forex: "Forex",
  geopolitics: "Geopolitics",
  technical: "Technical",
};

export const DIRECTION_LABELS: Record<ImpactDirection, string> = {
  up: "Leans up",
  down: "Leans down",
  mixed: "Mixed",
  unclear: "Unclear",
};

export const STRENGTH_LABELS: Record<ImpactStrength, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

export const STRENGTH_WEIGHT: Record<ImpactStrength, number> = { low: 1, medium: 2, high: 3 };

export const HORIZON_LABELS: Record<ImpactHorizon, string> = {
  intraday: "Intraday",
  days: "Days",
  weeks: "Weeks",
};

export const CHANNEL_LABELS: Record<ImpactChannel, string> = {
  mention: "Named in the story",
  monetary_policy: "Through rate expectations",
  risk_sentiment: "Through risk appetite",
};

/** "BTC" for "BTC-PERP"; Intelligence tracks perpetuals only. */
export const symbolOf = (instrument: InstrumentId) => instrument.replace(/-PERP$/, "");

/** "1 story", "3 stories". */
export const storyCount = (count: number) => `${count} ${count === 1 ? "story" : "stories"}`;

/** Which way a count of stories leans on balance: more up than down, or the reverse. */
export type NetLean = "up" | "down";

/** The lean of `net`, up stories less down ones; none when they balance. */
export const leanOf = (net: number): NetLean | undefined =>
  net > 0 ? "up" : net < 0 ? "down" : undefined;
