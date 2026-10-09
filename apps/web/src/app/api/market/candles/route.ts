import { type CandleSeries, getCandles } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { marketQuery } from "@/lib/server/market";
import {
  failureResponse,
  invalidRequest,
  json,
  UNAVAILABLE,
  unauthenticated,
  unavailableResponse,
} from "@/lib/server/responses";
import { sessionToken } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Candle history, oldest first; `before_ms` pages back. */
export async function GET(request: Request) {
  const query = marketQuery(new URL(request.url), ["limit", "before_ms"]);
  if (!query) return invalidRequest();
  const token = await sessionToken();
  if (!token) return unauthenticated();
  try {
    const result = await getCandles(await apiTransport(), token, query, {
      signal: request.signal,
    });
    return result.ok ? json<CandleSeries>(result.data) : failureResponse(result);
  } catch {
    return unavailableResponse("market_candles_unavailable", UNAVAILABLE.market);
  }
}
