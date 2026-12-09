import { type AlertChanges, getAlertChanges } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, integerParam, onlyParams } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What changed for the person since `version`: their alerts and the notifications after
 *  `after` when it moved, the version alone when it did not. */
export const GET = apiRoute(
  { event: "alert_changes_unavailable", domain: "alerts" },
  async (request) => {
    const url = new URL(request.url);
    // A notification id, left out before any was seen; the version, left out on the first check.
    const after = integerParam(url.searchParams.get("after"), 1, Number.MAX_SAFE_INTEGER);
    const version = integerParam(url.searchParams.get("version"), 0, Number.MAX_SAFE_INTEGER);
    if (after === null || version === null || !onlyParams(url, ["after", "version"]))
      return invalidRequest();
    return withSession(async (token) =>
      resultResponse<AlertChanges>(
        await getAlertChanges(
          await apiTransport(),
          token,
          { after, version },
          { signal: request.signal },
        ),
      ),
    );
  },
);
