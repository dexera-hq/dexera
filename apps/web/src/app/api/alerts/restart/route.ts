import { type AlertList, isAlertSelection, restartAlerts } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Restarts the listed alerts that triggered or expired; answers with every listed alert. */
export const POST = apiRoute(
  { event: "alerts_restart_unavailable", domain: "alerts", sameOrigin: true },
  (request) =>
    withJson(request, isAlertSelection, (body) =>
      withSession(async (token) =>
        resultResponse<AlertList>(
          await restartAlerts(await apiTransport(), token, body, { signal: request.signal }),
        ),
      ),
    ),
);
