import {
  getNotifications,
  isNotificationKindsUpdate,
  markNotifications,
  type NotificationList,
} from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { emptyResponse, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The newest notifications, alert triggers and chat mentions, and the unread count of each kind. */
export const GET = apiRoute(
  { event: "notifications_unavailable", domain: "notifications" },
  (request) =>
    withSession(async (token) =>
      resultResponse<NotificationList>(
        await getNotifications(await apiTransport(), token, { signal: request.signal }),
      ),
    ),
);

/** Marks every notification of the listed kinds read or unread. */
export const PATCH = apiRoute(
  { event: "notifications_mark_unavailable", domain: "notifications", sameOrigin: true },
  (request) =>
    withJson(request, isNotificationKindsUpdate, (body) =>
      withSession(async (token) => {
        const result = await markNotifications(await apiTransport(), token, body, {
          signal: request.signal,
        });
        return emptyResponse(result);
      }),
    ),
);
