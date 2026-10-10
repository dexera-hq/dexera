import { type Alert, restartAlert } from "@dexera/api-client";
import { type AlertContext, alertParam, unknownAlert } from "@/lib/server/alerts";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Restarts a triggered or expired alert, from the value's current side. */
export const POST = apiRoute<AlertContext>(
  { event: "alert_restart_unavailable", domain: "alerts", sameOrigin: true },
  async (request, context) => {
    const alert = await alertParam(context);
    if (!alert) return unknownAlert();
    return withSession(async (token) =>
      resultResponse<Alert>(
        await restartAlert(await apiTransport(), token, alert, { signal: request.signal }),
      ),
    );
  },
);
