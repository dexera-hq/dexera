import { getNewsSources } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The news sources, their licences and how their latest runs went. */
export const GET = apiRoute({ event: "news_unavailable", domain: "news" }, (request) =>
  withSession(async (token) =>
    resultResponse(await getNewsSources(await apiTransport(), token, { signal: request.signal })),
  ),
);
