import { getWatchlistQuotes } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, onlyParams } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** For pages opened before the stream of prices existed. Nothing here calls it any more. */
export const GET = apiRoute(
  { event: "watchlist_prices_unavailable", domain: "watchlists" },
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
      return resultResponse(
        await getWatchlistQuotes(await apiTransport(), token, list, { signal: request.signal }),
      );
    }),
);
