/** How Intelligence names what the API sends. Presentation only. */
import type {
  ImpactChannel,
  ImpactDirection,
  ImpactHorizon,
  ImpactStrength,
  InstrumentId,
  NewsCategory,
  NewsSourceStatus,
  NewsWindow,
  SourceKind,
  StoredField,
} from "@dexera/api-client";
import type { BadgeTone } from "@/components/arc/badge/badge";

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

export const WINDOW_LABELS: Record<NewsWindow, string> = { day: "24 hours", week: "7 days" };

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

export const STATUS_LABELS: Record<NewsSourceStatus, { label: string; tone: BadgeTone }> = {
  waiting: { label: "Not read yet", tone: "neutral" },
  fresh: { label: "New stories", tone: "success" },
  unchanged: { label: "Up to date", tone: "success" },
  unreachable: { label: "Unreachable", tone: "warning" },
  rejected: { label: "Refused", tone: "danger" },
  malformed: { label: "Unreadable", tone: "danger" },
  oversized: { label: "Too large", tone: "danger" },
};

export const KIND_LABELS: Record<SourceKind, string> = { rss: "RSS feed" };

export const STORED_LABELS: Record<StoredField, string> = {
  headline: "Headline",
  link: "Link",
  published_at: "Time",
  byline: "Byline",
  section: "Section",
};

/** "BTC" for "BTC-PERP"; Intelligence tracks perpetuals only. */
export const symbolOf = (instrument: InstrumentId) => instrument.replace(/-PERP$/, "");

/** Kinds of evidence the pipeline is built to take next (ADR 0019). Not sources yet. */
export const PLANNED_SOURCES = [
  { name: "Pipelines", detail: "Flows and outages on oil and gas pipelines" },
  { name: "Flights", detail: "Cargo and private flight activity" },
  { name: "Seasonality", detail: "How markets have tended to move at this time of year" },
  { name: "COT reports", detail: "Weekly positioning of futures traders" },
] as const;
