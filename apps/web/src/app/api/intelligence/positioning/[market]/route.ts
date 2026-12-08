import { API_ENUMS, API_ERRORS, getPositioningHistory, isOneOf } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { failureResponse, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One futures market's stored weeks. */
export const GET = apiRoute<{ params: Promise<{ market: string }> }>(
  { event: "context_unavailable", domain: "news" },
  async (request, { params }) => {
    const { market } = await params;
    if (!isOneOf(API_ENUMS.CotMarket, market)) return failureResponse(API_ERRORS.unknown_market);
    return withSession(async (token) =>
      resultResponse(
        await getPositioningHistory(
          await apiTransport(),
          token,
          market,
          {},
          {
            signal: request.signal,
          },
        ),
      ),
    );
  },
);
