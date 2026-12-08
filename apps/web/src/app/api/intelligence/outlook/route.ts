import { getOutlook } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Every tracked market's outlook. */
export const GET = apiRoute({ event: "context_unavailable", domain: "news" }, async (request) =>
  withSession(async (token) =>
    resultResponse(await getOutlook(await apiTransport(), token, { signal: request.signal })),
  ),
);
