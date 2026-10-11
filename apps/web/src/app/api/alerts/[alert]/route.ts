import { type Alert, deleteAlert, editAlert, isAlertRequest } from "@dexera/api-client";
import { type AlertContext, alertParam, unknownAlert } from "@/lib/server/alerts";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { emptyResponse, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Replaces the alert's definition and arms it again. */
export const PUT = apiRoute<AlertContext>(
  { event: "alert_edit_unavailable", domain: "alerts", sameOrigin: true },
  async (request, context) => {
    const alert = await alertParam(context);
    if (!alert) return unknownAlert();
    return withJson(request, isAlertRequest, (body) =>
      withSession(async (token) =>
        resultResponse<Alert>(
          await editAlert(await apiTransport(), token, alert, body, { signal: request.signal }),
        ),
      ),
    );
  },
);

/** Deletes the alert; its notifications stay. */
export const DELETE = apiRoute<AlertContext>(
  { event: "alert_delete_unavailable", domain: "alerts", sameOrigin: true },
  async (request, context) => {
    const alert = await alertParam(context);
    if (!alert) return unknownAlert();
    return withSession(async (token) => {
      const result = await deleteAlert(await apiTransport(), token, alert, {
        signal: request.signal,
      });
      return emptyResponse(result);
    });
  },
);
