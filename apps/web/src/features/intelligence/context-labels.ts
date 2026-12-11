/** How Intelligence names positioning, seasonality, the calendar and the outlook. Presentation
 *  only. The page never names where a figure comes from: it is Dexera's Intelligence. */
import type {
  CalendarEvent,
  CentralBank,
  CotMarket,
  Crowding,
  EventImportance,
  EventKind,
  EventNote,
  TraderGroup,
  VolRegime,
} from "@dexera/api-client";
import type { BadgeTone } from "@/components/arc/badge/badge";
import { formatTime } from "@/lib/time";
import type { Side } from "./labels";

export const FUTURES_LABELS = {
  bitcoin: "Bitcoin",
  ether: "Ether",
  solana: "Solana",
  xrp: "XRP",
  gold: "Gold",
  silver: "Silver",
  crude_oil: "Crude oil",
  sp500: "S&P 500",
  nasdaq100: "Nasdaq 100",
  dollar_index: "US dollar index",
  treasury_10y: "10Y Treasury",
  vix: "VIX",
} satisfies Record<CotMarket, string>;

/** The futures markets in the groups the Positioning tab lists them in. */
export const FUTURES_GROUPS: readonly { title: string; markets: readonly CotMarket[] }[] = [
  { title: "Crypto", markets: ["bitcoin", "ether", "solana", "xrp"] },
  { title: "Commodities", markets: ["gold", "silver", "crude_oil"] },
  {
    title: "Indices, rates and the dollar",
    markets: ["sp500", "nasdaq100", "dollar_index", "treasury_10y", "vix"],
  },
];

export const GROUP_LABELS = {
  dealers: "Dealers",
  asset_managers: "Asset managers",
  leveraged_funds: "Leveraged funds",
  producers: "Producers",
  swap_dealers: "Swap dealers",
  managed_money: "Managed money",
  other_reportables: "Other large traders",
  small_traders: "Small traders",
} satisfies Record<TraderGroup, string>;

export const CROWDING_LABELS = {
  crowded_short: "Crowded short",
  short: "Leaning short",
  neutral: "Neutral",
  long: "Leaning long",
  crowded_long: "Crowded long",
} satisfies Record<Crowding, string>;

/** Which way a crowding reads: the side the speculators are on. */
export const CROWDING_SIDE = {
  crowded_short: "down",
  short: "down",
  neutral: undefined,
  long: "up",
  crowded_long: "up",
} satisfies Record<Crowding, Side | undefined>;

/** A crowding's badge: a warning at either crowded end. */
export const CROWDING_TONE = {
  crowded_short: "warning",
  short: "info",
  neutral: "neutral",
  long: "info",
  crowded_long: "warning",
} satisfies Record<Crowding, BadgeTone>;

export const REGIME_LABELS = {
  compressed: "Calm",
  normal: "Normal",
  elevated: "Elevated",
  extreme: "Extreme",
} satisfies Record<VolRegime, string>;

/** A volatility regime's badge: a warning off the normal. */
export const REGIME_TONE = {
  compressed: "warning",
  normal: "neutral",
  elevated: "warning",
  extreme: "warning",
} satisfies Record<VolRegime, BadgeTone>;

const EVENT_LABELS = {
  rate_decision: "Rate decision",
  inflation: "US inflation",
  jobs: "US jobs report",
  positioning_release: "Weekly futures positioning",
  options_expiry: "Monthly crypto options expiry",
  futures_expiry: "Monthly crypto futures expiry",
  economic_release: "Economic release",
} satisfies Record<EventKind, string>;

export const NOTE_LABELS = {
  projections: "With projections",
  quarterly: "Quarterly",
  delayed: "Moved for a holiday",
} satisfies Record<EventNote, string>;

export const IMPORTANCE_LABELS = {
  low: "Low importance",
  medium: "Medium importance",
  high: "High importance",
} satisfies Record<EventImportance, string>;

/** A word for each kind on the calendar's board, where room is short. */
const EVENT_SHORT_LABELS = {
  rate_decision: "Rates",
  inflation: "CPI",
  jobs: "Jobs",
  positioning_release: "Positions",
  options_expiry: "Options",
  futures_expiry: "Futures",
  economic_release: "Macro",
} satisfies Record<EventKind, string>;

/** Whose rate decision, in full and where room is short. */
const BANK_LABELS = {
  fed: { full: "Fed rate decision", short: "Fed" },
  ecb: { full: "ECB rate decision", short: "ECB" },
  boj: { full: "BoJ rate decision", short: "BoJ" },
} satisfies Record<CentralBank, { full: string; short: string }>;

type Labelled = Pick<CalendarEvent, "kind" | "bank" | "economic">;

/** What an event is: an economic release's title, a rate decision by its bank, or its kind. */
export const eventLabel = (event: Labelled) =>
  event.economic
    ? event.economic.title
    : event.bank
      ? BANK_LABELS[event.bank].full
      : EVENT_LABELS[event.kind];

/** An event in a word, for the calendar's board. */
export const eventShortLabel = (event: Labelled) =>
  event.economic
    ? `${event.economic.currency} ${event.economic.title}`
    : event.bank
      ? BANK_LABELS[event.bank].short
      : EVENT_SHORT_LABELS[event.kind];

/** When an event is, "About 12:00" when its publisher sets no time. */
export const eventTime = (event: Pick<CalendarEvent, "at_ms" | "approximate_time">) =>
  `${event.approximate_time ? "About " : ""}${formatTime(event.at_ms)}`;
