import { openMarketStream } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { marketQuery } from "@/lib/server/market";
import {
  eventStream,
  failureResponse,
  invalidRequest,
  UNAVAILABLE,
  unauthenticated,
  unavailableResponse,
} from "@/lib/server/responses";
import { sessionToken } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Live candle and ticker updates as server-sent events, passed through from the API. */
export async function GET(request: Request) {
  const query = marketQuery(new URL(request.url));
  if (!query) return invalidRequest();
  const token = await sessionToken();
  if (!token) return unauthenticated();
  try {
    const result = await openMarketStream(await apiTransport(), token, query, {
      signal: request.signal,
    });
    return result.ok ? eventStream(result.data) : failureResponse(result);
  } catch {
    return unavailableResponse("market_stream_unavailable", UNAVAILABLE.market);
  }
}
