import { getNewsOverview } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { overviewQuery } from "@/lib/server/intelligence";
import { apiRoute } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Stories per tracked market and category over a span of at most a day, an hour a bucket. */
export const GET = apiRoute({ event: "news_unavailable", domain: "news" }, async (request) => {
  const query = overviewQuery(new URL(request.url));
  if (!query) return invalidRequest();
  return withSession(async (token) =>
    resultResponse(
      await getNewsOverview(await apiTransport(), token, query, { signal: request.signal }),
    ),
  );
});
