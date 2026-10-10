import {
  type Alert,
  type AlertEvent,
  type AlertId,
  type AlertList,
  type AlertRequest,
  type InstrumentId,
  isAlert,
  isAlertEvent,
  isAlertList,
  isMarketEvent,
  isNotificationList,
  type NotificationId,
  type NotificationKind,
  type NotificationList,
  readEventStream,
  type Ticker,
} from "@dexera/api-client";
import { WEB_API } from "@/lib/web-api";
import { webEmpty, webJson, webStream, withQuery } from "@/lib/web-client";

export function fetchAlerts(signal?: AbortSignal): Promise<AlertList> {
  return webJson(WEB_API.alerts, isAlertList, { signal });
}

export function createAlert(body: AlertRequest): Promise<Alert> {
  return webJson(WEB_API.alerts, isAlert, { method: "POST", json: body, expect: 201 });
}

/** Saves the alert's new definition; the API arms it again. */
export function editAlert(alert: AlertId, body: AlertRequest): Promise<Alert> {
  return webJson(WEB_API.alert(alert), isAlert, { method: "PUT", json: body });
}

export function restartAlert(alert: AlertId): Promise<Alert> {
  return webJson(WEB_API.alertRestart(alert), isAlert, { method: "POST" });
}

/** Restarts the listed alerts that triggered or expired; resolves to every listed alert as it
 *  now stands. Alerts whose expiration passed stay as they are. */
export function restartAlerts(alerts: AlertId[]): Promise<AlertList> {
  return webJson(WEB_API.alertsRestart, isAlertList, { method: "POST", json: { alerts } });
}

export function deleteAlert(alert: AlertId): Promise<void> {
  return webEmpty(WEB_API.alert(alert), { method: "DELETE" });
}

/** Deletes the listed alerts at once; their notifications stay. */
export function deleteAlerts(alerts: AlertId[]): Promise<void> {
  return webEmpty(WEB_API.alertsDelete, { method: "POST", json: { alerts } });
}

export function fetchNotifications(signal?: AbortSignal): Promise<NotificationList> {
  return webJson(WEB_API.notifications, isNotificationList, { signal });
}

export function markNotification(notification: NotificationId, read: boolean): Promise<void> {
  return webEmpty(WEB_API.notification(notification), { method: "PATCH", json: { read } });
}

/** Marks every notification of `kinds` read or unread; other kinds stay as they are. */
export function markNotifications(kinds: NotificationKind[], read: boolean): Promise<void> {
  return webEmpty(WEB_API.notifications, { method: "PATCH", json: { read, kinds } });
}

export function deleteNotification(notification: NotificationId): Promise<void> {
  return webEmpty(WEB_API.notification(notification), { method: "DELETE" });
}

/** Deletes the read notifications of `kinds`; other kinds stay as they are. */
export function clearNotifications(kinds: NotificationKind[]): Promise<void> {
  return webEmpty(WEB_API.notificationsClear, { method: "POST", json: { kinds } });
}

/** The person's alerts and their notifications after `after` (every one when undefined), until
 *  the server ends the stream (about ten minutes) or `signal` aborts. */
export async function* alertEvents(
  after: NotificationId | undefined,
  signal: AbortSignal,
): AsyncGenerator<AlertEvent> {
  const path = withQuery(WEB_API.alertStream, { after });
  yield* readEventStream(await webStream(path, { signal }), isAlertEvent);
}

/**
 * The market's latest 24 hour statistics, the ones alerts are checked against: the first update
 * of its live stream, which then closes. Null when the stream ends without one.
 */
export async function fetchTicker(
  instrument: InstrumentId,
  signal: AbortSignal,
): Promise<Ticker | null> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener("abort", stop);
  try {
    const path = withQuery(WEB_API.marketStream, { instrument, interval: "1m" });
    const body = await webStream(path, { signal: controller.signal });
    for await (const event of readEventStream(body, isMarketEvent)) {
      return event.type === "update" ? event.ticker : null;
    }
    return null;
  } finally {
    signal.removeEventListener("abort", stop);
    controller.abort();
  }
}
