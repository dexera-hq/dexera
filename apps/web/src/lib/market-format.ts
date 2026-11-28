// How markets and prices read across the dashboard.
import type { Instrument, InstrumentId, InstrumentList, Ticker } from "@dexera/api-client";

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

/** The market's base asset, for its logo: read from the id ("BTC-PERP") until the catalog loads. */
export function marketBase(id: InstrumentId, instrument: Instrument | undefined): string {
  return instrument?.base ?? id.split("-")[0] ?? id;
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
