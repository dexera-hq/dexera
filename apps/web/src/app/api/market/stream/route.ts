import { openMarketStream } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { marketQuery } from "@/lib/server/market";
import { apiRoute } from "@/lib/server/request";
import { eventStream, failureResponse, invalidRequest } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Live candle and ticker updates as server-sent events, passed through from the API. */
export const GET = apiRoute(
  { event: "market_stream_unavailable", domain: "market" },
  async (request) => {
    const query = marketQuery(new URL(request.url));
    if (!query) return invalidRequest();
    return withSession(async (token) => {
      const result = await openMarketStream(await apiTransport(), token, query, {
        signal: request.signal,
      });
      return result.ok ? eventStream(result.data) : failureResponse(result);
    });
  },
);
