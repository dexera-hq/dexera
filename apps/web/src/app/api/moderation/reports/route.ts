import { getReports } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, beforeParam } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The queue of reports, newest first. */
export const GET = apiRoute(
  { event: "moderation_reports_unavailable", domain: "chat" },
  async (request) => {
    const url = new URL(request.url);
    const before = beforeParam(url, ["closed"]);
    if (before === null) return invalidRequest();
    const closed = url.searchParams.get("closed") === "true";
    return withSession(async (token) =>
      resultResponse(
        await getReports(
          await apiTransport(),
          token,
          { closed, before },
          { signal: request.signal },
        ),
      ),
    );
  },
);
