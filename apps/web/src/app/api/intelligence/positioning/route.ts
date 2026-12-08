import { getPositioning } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { positioningQuery } from "@/lib/server/intelligence";
import { apiRoute } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Every followed futures market's latest week of positioning, now or as of a past moment. */
export const GET = apiRoute({ event: "context_unavailable", domain: "news" }, async (request) => {
  const query = positioningQuery(new URL(request.url));
  if (!query) return invalidRequest();
  return withSession(async (token) =>
    resultResponse(
      await getPositioning(await apiTransport(), token, query, { signal: request.signal }),
    ),
  );
});
