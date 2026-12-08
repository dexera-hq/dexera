import { getPositioning } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Every followed futures market's latest week of positioning. */
export const GET = apiRoute({ event: "context_unavailable", domain: "news" }, async (request) =>
  withSession(async (token) =>
    resultResponse(
      await getPositioning(await apiTransport(), token, {}, { signal: request.signal }),
    ),
  ),
);
