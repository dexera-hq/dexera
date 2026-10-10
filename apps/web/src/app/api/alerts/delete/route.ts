import { deleteAlerts, isAlertSelection } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { emptyResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Deletes the listed alerts at once; their notifications stay. */
export const POST = apiRoute(
  { event: "alerts_delete_unavailable", domain: "alerts", sameOrigin: true },
  (request) =>
    withJson(request, isAlertSelection, (body) =>
      withSession(async (token) => {
        const result = await deleteAlerts(await apiTransport(), token, body, {
          signal: request.signal,
        });
        return emptyResponse(result);
      }),
    ),
);
