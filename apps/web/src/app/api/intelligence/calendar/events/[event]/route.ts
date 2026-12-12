import { API_ERRORS, getCalendarEventHistory } from "@dexera/api-client";
import { isEconomicEventId } from "@/lib/server/intelligence";
import { intelligenceRoute } from "@/lib/server/intelligence-route";
import { failureResponse } from "@/lib/server/responses";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Historical and upcoming prints for one economic calendar series. */
export const GET = intelligenceRoute(
  "context",
  async (_request, { params }: { params: Promise<{ event: string }> }) => {
    const { event } = await params;
    return isEconomicEventId(event) ? event : failureResponse(API_ERRORS.unknown_event);
  },
  getCalendarEventHistory,
);
