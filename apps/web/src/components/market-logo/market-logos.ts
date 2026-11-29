import type { InstrumentId } from "@dexera/api-client";
import { MARKET_LOGOS } from "./generated/market-logos";

/**
 * The path of the logo the app carries for a market, or null. By market rather than by asset:
 * anyone can deploy a spot token under a known ticker, such as `MON` or `TRUMP`.
 */
export function carriedLogo(market: InstrumentId): string | null {
  return Object.hasOwn(MARKET_LOGOS, market) ? `/assets/markets/${MARKET_LOGOS[market]}.svg` : null;
}

/** What stands in for a logo: the start of the asset's symbol. */
export function monogram(market: InstrumentId): string {
  return market.split("-", 1)[0]?.slice(0, 2) ?? "";
}
