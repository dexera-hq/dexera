import { getCalendar } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { calendarQuery } from "@/lib/server/intelligence";
import { apiRoute } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Scheduled events over a span of at most a quarter. */
export const GET = apiRoute({ event: "context_unavailable", domain: "news" }, async (request) => {
  const query = calendarQuery(new URL(request.url));
  if (!query) return invalidRequest();
  return withSession(async (token) =>
    resultResponse(
      await getCalendar(await apiTransport(), token, query, { signal: request.signal }),
    ),
  );
});
