import { API_LIMITS, getWatchlists, isWatchlists, putWatchlists } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = apiRoute({ event: "watchlists_unavailable", domain: "watchlists" }, (request) =>
  withSession(async (token) =>
    resultResponse(await getWatchlists(await apiTransport(), token, { signal: request.signal })),
  ),
);

export const PUT = apiRoute(
  { event: "watchlists_save_unavailable", domain: "watchlists", sameOrigin: true },
  (request) =>
    withSession((token) =>
      withJson(
        request,
        isWatchlists,
        async (body) =>
          resultResponse(
            await putWatchlists(await apiTransport(), token, body, { signal: request.signal }),
          ),
        API_LIMITS.watchlist_body_bytes,
      ),
    ),
);
