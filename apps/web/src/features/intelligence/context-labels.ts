/** How Intelligence names positioning, seasonality, the calendar and the outlook. Presentation
 *  only. The page never names where a figure comes from: it is Dexera's Intelligence. */
import type {
  CotMarket,
  Crowding,
  EventImportance,
  EventKind,
  EventNote,
  OutlookFactor,
  TraderGroup,
  VolRegime,
} from "@dexera/api-client";

export const FUTURES_LABELS: Record<CotMarket, string> = {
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
};

/** The futures markets in the groups the Positioning tab lists them in. */
export const FUTURES_GROUPS: readonly { title: string; markets: readonly CotMarket[] }[] = [
  { title: "Crypto", markets: ["bitcoin", "ether", "solana", "xrp"] },
  { title: "Commodities", markets: ["gold", "silver", "crude_oil"] },
  {
    title: "Indices, rates and the dollar",
    markets: ["sp500", "nasdaq100", "dollar_index", "treasury_10y", "vix"],
  },
];

export const GROUP_LABELS: Record<TraderGroup, string> = {
  dealers: "Dealers",
  asset_managers: "Asset managers",
  leveraged_funds: "Leveraged funds",
  producers: "Producers",
  swap_dealers: "Swap dealers",
  managed_money: "Managed money",
  other_reportables: "Other large traders",
  small_traders: "Small traders",
};

export const CROWDING_LABELS: Record<Crowding, string> = {
  crowded_short: "Crowded short",
  short: "Leaning short",
  neutral: "Neutral",
  long: "Leaning long",
  crowded_long: "Crowded long",
};

/** Which way a crowding reads: the side the speculators are on. */
export const CROWDING_SIDE: Record<Crowding, "up" | "down" | undefined> = {
  crowded_short: "down",
  short: "down",
  neutral: undefined,
  long: "up",
  crowded_long: "up",
};

export const REGIME_LABELS: Record<VolRegime, string> = {
  compressed: "Calm",
  normal: "Normal",
  elevated: "Elevated",
  extreme: "Extreme",
};

export const EVENT_LABELS: Record<EventKind, string> = {
  rate_decision: "Fed rate decision",
  inflation: "US inflation",
  jobs: "US jobs report",
  positioning_release: "Weekly futures positioning",
  options_expiry: "Monthly crypto options expiry",
  futures_expiry: "Monthly crypto futures expiry",
};

export const NOTE_LABELS: Record<EventNote, string> = {
  projections: "With projections",
  quarterly: "Quarterly",
  delayed: "Moved for a holiday",
};

export const IMPORTANCE_LABELS: Record<EventImportance, string> = {
  low: "Low importance",
  medium: "Medium importance",
  high: "High importance",
};

/** What one factor of an outlook says, in a short sentence. */
export function factorText({ reason, direction }: OutlookFactor): string {
  switch (reason) {
    case "news_leaning":
      return direction === "down" ? "Today's news leans down" : "Today's news leans up";
    case "news_split":
      return "Today's news is split";
    case "crowded_long":
      return "Speculators are crowded long";
    case "crowded_short":
      return "Speculators are crowded short";
    case "speculators_buying":
      return "Speculators bought last week";
    case "speculators_selling":
      return "Speculators sold last week";
    case "seasonally_strong":
      return "This time of year has often been strong";
    case "seasonally_weak":
      return "This time of year has often been weak";
    case "volatility_compressed":
      return "Volatility is unusually low";
    case "volatility_elevated":
      return "Volatility is unusually high";
    case "event_ahead":
      return "A scheduled event is close";
  }
}

const MONTHS = new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" });
/** "Jan" to "Dec", in the viewer's language. */
export const MONTH_NAMES = Array.from({ length: 12 }, (_, month) =>
  MONTHS.format(Date.UTC(2026, month, 1)),
);
const WEEKDAYS = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
/** Monday first, as the statistics are. */
export const WEEKDAY_NAMES = Array.from({ length: 7 }, (_, day) =>
  WEEKDAYS.format(Date.UTC(2026, 0, 5 + day)),
);

/** "+4.2%", "-0.8%", "0.0%". */
export const signedPct = (value: number, digits = 1) =>
  `${value > 0 ? "+" : value < 0 ? "-" : ""}${Math.abs(value).toFixed(digits)}%`;

/** "1,234" or "-1,234" contracts, "+1,234" with `signed`. */
export function contracts(value: number, signed = false) {
  const text = Math.abs(value).toLocaleString();
  return value < 0 ? `-${text}` : signed && value > 0 ? `+${text}` : text;
}

/** "1st", "52nd", "83rd". */
export function ordinal(value: number) {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
}

/** Which way a signed figure points, for its color. */
export const signOf = (value: number | null | undefined) =>
  value === null || value === undefined || value === 0 ? undefined : value > 0 ? "up" : "down";
