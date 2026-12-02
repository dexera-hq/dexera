// How markets and prices read across the dashboard.
import type { Instrument, InstrumentId, InstrumentList, Ticker } from "@dexera/api-client";
import { pad } from "./time";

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

/** Hourly funding rate as a signed 4-decimal percentage, e.g. `+0.0013%`. */
export function formatFundingRate(ratio: number): string {
  return fundingFormat.format(ratio);
}

const HOURS_PER_YEAR = 24 * 365;

/** Annualized funding rate from an hourly ratio, e.g. `+10.95%`. */
export function formatAnnualizedFunding(hourlyRatio: number): string {
  return formatChange(hourlyRatio * HOURS_PER_YEAR);
}

const usdCompactFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});

/** Compact USD notional value, e.g. `$2.14B` or `$450.2M`. */
export function formatUsdCompact(value: number): string {
  return usdCompactFormat.format(value);
}

/** Remaining time until the next funding settlement as `MM:SS` (or `HH:MM:SS` at >= 1 hour). */
export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}
