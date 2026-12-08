import {
  API_ENUMS,
  API_ERRORS,
  type CotMarket,
  getPositioningHistory,
  isOneOf,
  type PositioningQuery,
} from "@dexera/api-client";
import { positioningQuery } from "@/lib/server/intelligence";
import { intelligenceRoute } from "@/lib/server/intelligence-route";
import { failureResponse } from "@/lib/server/responses";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One futures market's stored weeks, now or as of a past moment. */
export const GET = intelligenceRoute(
  "context",
  async (request, { params }: { params: Promise<{ market: string }> }) => {
    const { market } = await params;
    if (!isOneOf(API_ENUMS.CotMarket, market)) return failureResponse(API_ERRORS.unknown_market);
    const query = positioningQuery(new URL(request.url));
    return query && { market, query };
  },
  (transport, token, { market, query }: { market: CotMarket; query: PositioningQuery }, options) =>
    getPositioningHistory(transport, token, market, query, options),
);
