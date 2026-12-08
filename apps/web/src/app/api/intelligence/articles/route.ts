import { getNewsArticles } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { newsQuery } from "@/lib/server/intelligence";
import { apiRoute } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Stored stories, newest first. */
export const GET = apiRoute({ event: "news_unavailable", domain: "news" }, async (request) => {
  const query = newsQuery(new URL(request.url));
  if (!query) return invalidRequest();
  return withSession(async (token) =>
    resultResponse(
      await getNewsArticles(await apiTransport(), token, query, { signal: request.signal }),
    ),
  );
});
