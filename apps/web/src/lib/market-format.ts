// How markets and prices read across the dashboard.
import {
  API_LIMITS,
  type Instrument,
  type InstrumentId,
  type InstrumentList,
  type PerpetualTicker,
  type Ticker,
} from "@dexera/api-client";
import { clamp } from "./scale";
import { DAY_MS, pad, SECOND_MS } from "./time";

/** The market catalog: the listed markets, and the delisted ones kept for their history. */
export type MarketCatalog = Pick<InstrumentList, "instruments" | "delisted">;

/** The catalog until it loads. */
export const EMPTY_CATALOG: MarketCatalog = { instruments: [], delisted: [] };

/** A listed or delisted market. */
export function findMarket(catalog: MarketCatalog, id: InstrumentId): Instrument | undefined {
  return (
    catalog.instruments.find((item) => item.id === id) ??
    catalog.delisted.find((item) => item.id === id)
  );
}

/** Whether the market is no longer listed: it has history but no live prices. */
export function isDelisted(catalog: MarketCatalog, id: InstrumentId): boolean {
  return catalog.delisted.some((item) => item.id === id);
}

/** "BTC perpetual" or "ETH/USDC". */
export function marketName(instrument: Instrument): string {
  return instrument.kind === "perpetual"
    ? `${instrument.base} perpetual`
    : `${instrument.base}/${instrument.quote}`;
}

/** The market's name, or its id until the catalog that names it loads. */
export function marketTitle(id: InstrumentId, instrument: Instrument | undefined): string {
  return instrument ? marketName(instrument) : id;
}

/** The market's price precision; two decimals until the catalog that sets it loads. */
export function priceDecimals(instrument: Instrument | undefined): number {
  return instrument?.price_decimals ?? 2;
}

/** The change over the last 24 hours as a ratio, +0.05 for 5%; alerts on it use this too. */
export function change24h(ticker: Ticker): number {
  return ticker.last / ticker.open_24h - 1;
}

const priceFormats = new Map<number, Intl.NumberFormat>();

export function formatPrice(value: number, decimals: number): string {
  let format = priceFormats.get(decimals);
  if (!format) {
    format = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    priceFormats.set(decimals, format);
  }
  return format.format(value);
}

const percentFormat = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});

export function formatChange(ratio: number): string {
  return percentFormat.format(ratio);
}

const compactFormat = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});

export function formatVolume(value: number): string {
  return compactFormat.format(value);
}

const fundingFormat = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
  signDisplay: "exceptZero",
});

/** A funding rate for one interval as a signed percentage to four decimals: `+0.0013%`. */
export function formatFundingRate(ratio: number): string {
  return fundingFormat.format(ratio);
}

/** Funding settlements in a 365 day year, at the interval the contract states. */
const FUNDINGS_PER_YEAR = (365 * DAY_MS) / (API_LIMITS.funding_interval_seconds * SECOND_MS);

/** A funding rate for one interval, paid every interval for a year: `+10.95%`. */
export function formatAnnualFunding(ratio: number): string {
  return formatChange(ratio * FUNDINGS_PER_YEAR);
}

/** How often funding settles, in words: "every hour". */
export const FUNDING_EVERY = formatEvery(API_LIMITS.funding_interval_seconds);

function formatEvery(seconds: number): string {
  if (seconds % 3600 === 0)
    return seconds === 3600 ? "every hour" : `every ${seconds / 3600} hours`;
  return `every ${Math.round(seconds / 60)} minutes`;
}

/** Who pays whom at this funding rate. */
export function fundingPayer(ratio: number): string {
  if (ratio > 0) return "Longs pay shorts";
  if (ratio < 0) return "Shorts pay longs";
  return "Nobody pays";
}

const usdCompactFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});

/** A dollar amount in short: `$2.14B`, `$450.2M`. */
export function formatUsdCompact(value: number): string {
  return usdCompactFormat.format(value);
}

/** Time left as `mm:ss`, or `h:mm:ss` from an hour; never below zero. */
export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/** Where `value` sits between `low` (0) and `high` (1), held within them; the middle when the
 *  two meet. */
export function rangeShare(value: number, low: number, high: number): number {
  const span = high - low;
  return span > 0 ? clamp((value - low) / span, 0, 1) : 0.5;
}

/** Where the last price sits in the day's range, from 0 at the low to 1 at the high. */
export const rangePosition = (ticker: Pick<Ticker, "last" | "low_24h" | "high_24h">): number =>
  rangeShare(ticker.last, ticker.low_24h, ticker.high_24h);

const figureFormats = new Map<string, Intl.NumberFormat>();

/** Figures to `digits` decimals, signed as `signDisplay` says. */
function figureFormat(digits: number, signDisplay: "auto" | "exceptZero"): Intl.NumberFormat {
  const key = `${digits}:${signDisplay}`;
  let format = figureFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      signDisplay,
    });
    figureFormats.set(key, format);
  }
  return format;
}

/** A signed figure: "+1.3", "-0.4", and "0.0" for what rounds to zero. */
export const formatSigned = (value: number, digits = 1): string =>
  figureFormat(digits, "exceptZero").format(value);

/** A figure already in percent, signed: "+4.2%", "-0.8%", "0.0%". */
export const formatSignedPercent = (percent: number, digits = 1): string =>
  `${formatSigned(percent, digits)}%`;

/** A whole count such as contracts: "1,234" and "-1,234", or "+1,234" with `signed`. */
export const formatCount = (value: number, signed = false): string =>
  figureFormat(0, signed ? "exceptZero" : "auto").format(value);

const ordinals = new Intl.PluralRules("en-US", { type: "ordinal" });
const ORDINAL_SUFFIXES: Partial<Record<Intl.LDMLPluralRule, string>> = {
  one: "st",
  two: "nd",
  few: "rd",
};

/** "1st", "52nd", "83rd", "11th". */
export const ordinal = (value: number): string =>
  `${value}${ORDINAL_SUFFIXES[ordinals.select(value)] ?? "th"}`;

/** The mark's premium over the oracle as a ratio: +0.0003 when it is 0.03% above. */
export function premium(perpetual: Pick<PerpetualTicker, "mark" | "oracle">): number {
  return perpetual.mark / perpetual.oracle - 1;
}
