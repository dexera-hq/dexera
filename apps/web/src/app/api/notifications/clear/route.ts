import { clearNotifications, isNotificationKinds } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { emptyResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Deletes the read notifications of the listed kinds. */
export const POST = apiRoute(
  { event: "notifications_clear_unavailable", domain: "notifications", sameOrigin: true },
  (request) =>
    withJson(request, isNotificationKinds, (body) =>
      withSession(async (token) => {
        const result = await clearNotifications(await apiTransport(), token, body, {
          signal: request.signal,
        });
        return emptyResponse(result);
      }),
    ),
);
