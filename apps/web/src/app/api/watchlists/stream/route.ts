import { openWatchlistStream } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, onlyParams } from "@/lib/server/request";
import { eventStream, failureResponse, invalidRequest } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A saved list's prices as server-sent events, passed through from the API. */
export const GET = apiRoute(
  { event: "watchlist_stream_unavailable", domain: "watchlists" },
  (request) =>
    withSession(async (token) => {
      const url = new URL(request.url);
      const list = url.searchParams.get("list");
      if (
        !list ||
        list.length > 36 ||
        url.searchParams.getAll("list").length !== 1 ||
        !onlyParams(url, ["list"])
      )
        return invalidRequest();
      const result = await openWatchlistStream(
        await apiTransport(),
        token,
        { list },
        { signal: request.signal },
      );
      return result.ok ? eventStream(result.data) : failureResponse(result);
    }),
);
