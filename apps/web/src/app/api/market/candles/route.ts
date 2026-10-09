import { type CandleSeries, getCandles } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { marketQuery } from "@/lib/server/market";
import { apiRoute } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Candle history, oldest first; `before_ms` pages back. */
export const GET = apiRoute(
  { event: "market_candles_unavailable", domain: "market" },
  async (request) => {
    const query = marketQuery(new URL(request.url), ["limit", "before_ms"]);
    if (!query) return invalidRequest();
    return withSession(async (token) =>
      resultResponse<CandleSeries>(
        await getCandles(await apiTransport(), token, query, { signal: request.signal }),
      ),
    );
  },
);
