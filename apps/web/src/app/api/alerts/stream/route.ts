import { openAlertStream } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, cursorParam } from "@/lib/server/request";
import { eventStream, failureResponse, invalidRequest } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The person's alerts and the notifications after `after` (every one without it); the API's
 *  event stream passed through. */
export const GET = apiRoute(
  { event: "alert_stream_unavailable", domain: "alerts" },
  async (request) => {
    // A notification id, left out before any was seen.
    const after = cursorParam(new URL(request.url), 1);
    if (after === null) return invalidRequest();
    return withSession(async (token) => {
      const result = await openAlertStream(
        await apiTransport(),
        token,
        { after },
        { signal: request.signal },
      );
      return result.ok ? eventStream(result.data) : failureResponse(result);
    });
  },
);
