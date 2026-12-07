/** How Intelligence names what the API sends. Presentation only. */
import type {
  ImpactChannel,
  ImpactDirection,
  ImpactHorizon,
  ImpactStrength,
  InstrumentId,
  NewsCategory,
  StoredField,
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

export const STORED_LABELS: Record<StoredField, string> = {
  headline: "Headline",
  link: "Link",
  published_at: "Time",
  byline: "Byline",
  section: "Section",
};

/** "BTC" for "BTC-PERP"; Intelligence tracks perpetuals only. */
export const symbolOf = (instrument: InstrumentId) => instrument.replace(/-PERP$/, "");
