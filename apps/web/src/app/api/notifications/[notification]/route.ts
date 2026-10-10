import { deleteNotification, isNotificationUpdate, markNotification } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import {
  type NotificationContext,
  notificationParam,
  unknownNotification,
} from "@/lib/server/notifications";
import { apiRoute, withJson } from "@/lib/server/request";
import { emptyResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Marks one notification read or unread. */
export const PATCH = apiRoute<NotificationContext>(
  { event: "notification_mark_unavailable", domain: "notifications", sameOrigin: true },
  async (request, context) => {
    const notification = await notificationParam(context);
    if (!notification) return unknownNotification();
    return withJson(request, isNotificationUpdate, (body) =>
      withSession(async (token) => {
        const result = await markNotification(await apiTransport(), token, notification, body, {
          signal: request.signal,
        });
        return emptyResponse(result);
      }),
    );
  },
);

/** Deletes one notification. */
export const DELETE = apiRoute<NotificationContext>(
  { event: "notification_delete_unavailable", domain: "notifications", sameOrigin: true },
  async (request, context) => {
    const notification = await notificationParam(context);
    if (!notification) return unknownNotification();
    return withSession(async (token) => {
      const result = await deleteNotification(await apiTransport(), token, notification, {
        signal: request.signal,
      });
      return emptyResponse(result);
    });
  },
);
