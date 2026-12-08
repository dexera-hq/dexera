import { API_ENUMS, API_ERRORS, getPositioningHistory, isOneOf } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { positioningQuery } from "@/lib/server/intelligence";
import { apiRoute } from "@/lib/server/request";
import { failureResponse, invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One futures market's stored weeks, now or as of a past moment. */
export const GET = apiRoute<{ params: Promise<{ market: string }> }>(
  { event: "context_unavailable", domain: "news" },
  async (request, { params }) => {
    const { market } = await params;
    if (!isOneOf(API_ENUMS.CotMarket, market)) return failureResponse(API_ERRORS.unknown_market);
    const query = positioningQuery(new URL(request.url));
    if (!query) return invalidRequest();
    return withSession(async (token) =>
      resultResponse(
        await getPositioningHistory(await apiTransport(), token, market, query, {
          signal: request.signal,
        }),
      ),
    );
  },
);
