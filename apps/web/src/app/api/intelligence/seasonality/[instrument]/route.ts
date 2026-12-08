import { API_ERRORS, getSeasonality, isInstrumentId } from "@dexera/api-client";
import { intelligenceRoute } from "@/lib/server/intelligence-route";
import { failureResponse } from "@/lib/server/responses";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One tracked market's seasonality, volatility and range. */
export const GET = intelligenceRoute(
  "context",
  async (_request, { params }: { params: Promise<{ instrument: string }> }) => {
    const { instrument } = await params;
    return isInstrumentId(instrument) ? instrument : failureResponse(API_ERRORS.unknown_market);
  },
  getSeasonality,
);
