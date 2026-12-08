import { API_ERRORS, getSeasonality, isInstrumentId } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { failureResponse, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One tracked market's seasonality, volatility, correlation and range. */
export const GET = apiRoute<{ params: Promise<{ instrument: string }> }>(
  { event: "context_unavailable", domain: "news" },
  async (request, { params }) => {
    const { instrument } = await params;
    if (!isInstrumentId(instrument)) return failureResponse(API_ERRORS.unknown_market);
    return withSession(async (token) =>
      resultResponse(
        await getSeasonality(await apiTransport(), token, instrument, { signal: request.signal }),
      ),
    );
  },
);
