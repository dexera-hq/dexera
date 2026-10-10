import {
  API_LIMITS,
  type CandleQuery,
  getInstruments,
  type InstrumentList,
  isInstrumentId,
  isInterval,
} from "@dexera/api-client";
import { apiTransport } from "./api";
import { logEvent } from "./log";
import { integerParam, onlyParams } from "./request";
import { sessionToken } from "./session";

/** Query parameters a market route may accept beyond the instrument and interval. */
type Optional = Exclude<keyof CandleQuery, "instrument" | "interval">;

/**
 * Reads market query parameters with the contract's guards and limits. Returns undefined for
 * anything malformed or unexpected, so only well-formed queries reach the API.
 */
export function marketQuery(url: URL, allowed: readonly Optional[] = []): CandleQuery | undefined {
  if (!onlyParams(url, ["instrument", "interval", ...allowed])) return undefined;
  const instrument = url.searchParams.get("instrument");
  const interval = url.searchParams.get("interval");
  if (!isInstrumentId(instrument) || !isInterval(interval)) return undefined;
  const limit = integerParam(url.searchParams.get("limit"), 1, API_LIMITS.candles);
  const before = integerParam(url.searchParams.get("before_ms"), 0, Number.MAX_SAFE_INTEGER);
  if (limit === null || before === null) return undefined;
  return { instrument, interval, limit, before_ms: before };
}

/**
 * The instrument catalog for server rendering, or null when market data is unavailable or
 * the request has no session (the page has already required one).
 */
export async function instrumentCatalog(): Promise<InstrumentList | null> {
  const token = await sessionToken();
  if (!token) return null;
  try {
    const result = await getInstruments(await apiTransport(), token);
    if (result.ok) return result.data;
    logEvent("market_catalog_rejected", { status: result.status });
  } catch {
    logEvent("market_catalog_unavailable");
  }
  return null;
}
