import {
  type Alert,
  type AlertList,
  createAlert,
  getAlerts,
  isAlertRequest,
} from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The person's alerts, newest first. */
export const GET = apiRoute({ event: "alerts_unavailable", domain: "alerts" }, (request) =>
  withSession(async (token) =>
    resultResponse<AlertList>(
      await getAlerts(await apiTransport(), token, { signal: request.signal }),
    ),
  ),
);

/** Creates an alert, armed from the side of its level the value is on now. */
export const POST = apiRoute(
  { event: "alert_create_unavailable", domain: "alerts", sameOrigin: true },
  (request) =>
    withJson(request, isAlertRequest, (body) =>
      withSession(async (token) =>
        resultResponse<Alert>(
          await createAlert(await apiTransport(), token, body, { signal: request.signal }),
          201,
        ),
      ),
    ),
);
