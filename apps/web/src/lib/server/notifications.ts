import { API_ERRORS, type NotificationId } from "@dexera/api-client";
import { serialParam } from "./request";
import { failureResponse } from "./responses";

/** The `[notification]` segment of a notification route. */
export type NotificationContext = { params: Promise<{ notification: string }> };

/** The notification a route names, or undefined when the segment names none. */
export async function notificationParam({
  params,
}: NotificationContext): Promise<NotificationId | undefined> {
  return serialParam((await params).notification);
}

export const unknownNotification = () => failureResponse(API_ERRORS.unknown_notification);
