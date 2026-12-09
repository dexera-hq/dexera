import assert from "node:assert/strict";
import test from "node:test";
import {
  ALERT_CONDITIONS,
  ALERT_FREQUENCIES,
  ALERT_METRICS,
  type AlertRequest,
  type ApiTransport,
  ApiUnavailableError,
  clearNotifications,
  createAlert,
  deleteAlert,
  deleteAlerts,
  deleteNotification,
  editAlert,
  getAlertChanges,
  getNotifications,
  isAlertChanges,
  isAlertId,
  isAlertNotification,
  isAlertRequest,
  isAlertSelection,
  isDelistingNotification,
  isMentionNotification,
  isNotification,
  isNotificationKinds,
  isNotificationKindsUpdate,
  isNotificationList,
  isOneOf,
  markNotification,
  markNotifications,
  restartAlert,
  restartAlerts,
} from "../src/index";

const TOKEN = "t".repeat(43);
const ALERT = "5d0c2b7e-3a41-4f6b-9a2e-8c1d7f3b6e90";
const request: AlertRequest = {
  instrument: "BTC-PERP",
  metric: "price",
  condition: "crossing_up",
  level: 50_010,
  frequency: "once",
};
const alert = {
  id: ALERT,
  ...request,
  status: "active",
  side: "below",
  trigger_count: 0,
  created_at: 1_800_000_000_000,
  updated_at: 1_800_000_000_000,
};
const notification = {
  kind: "alert",
  id: 4,
  alert: ALERT,
  instrument: "BTC-PERP",
  metric: "price",
  condition: "crossing_up",
  level: 50_010,
  value: 50_012.5,
  created_at: 1_800_000_000_500,
  read: false,
};

const mention = {
  kind: "mention",
  id: 5,
  room: "0b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d",
  room_name: "Lobby",
  message: 12,
  author: { name: "maya_chen" },
  excerpt: "@ada look at this",
  created_at: 1_800_000_000_900,
  read: false,
};

function respond(status: number, body: unknown, seen: Request[] = []): ApiTransport {
  return {
    baseUrl: "https://api.internal",
    fetch: async (request) => {
      seen.push(request);
      const isStream = typeof body === "string";
      return new Response(body === undefined ? null : isStream ? body : JSON.stringify(body), {
        status,
        headers: {
          "content-type": isStream ? "text/event-stream; charset=utf-8" : "application/json",
        },
      });
    },
  };
}

test("alert requests and enums follow the contract", () => {
  assert.ok(isAlertRequest(request));
  assert.ok(isAlertRequest({ ...request, expires_at: 1_800_000_000_000, message: "Breakout" }));
  assert.ok(!isAlertRequest({ ...request, level: "50010" }));
  assert.ok(!isAlertRequest({ ...request, message: "a".repeat(201) }));
  assert.ok(!isAlertRequest({ ...request, owner: "someone" }));
  assert.ok(isAlertId(ALERT));
  assert.ok(!isAlertId(ALERT.toUpperCase()));
  assert.deepEqual(ALERT_METRICS, [
    "price",
    "change_24h",
    "volume_24h",
    "funding_rate",
    "open_interest",
  ]);
  assert.deepEqual(ALERT_CONDITIONS, [
    "crossing",
    "crossing_up",
    "crossing_down",
    "above",
    "below",
  ]);
  assert.deepEqual(ALERT_FREQUENCIES, ["once", "every_time"]);
  assert.ok(isOneOf(ALERT_METRICS, "change_24h"));
  assert.ok(isOneOf(ALERT_METRICS, "funding_rate"));
  assert.ok(isOneOf(ALERT_METRICS, "open_interest"));
  assert.ok(isAlertRequest({ ...request, metric: "funding_rate", level: 0.01 }));
  assert.ok(isAlertRequest({ ...request, metric: "open_interest", level: 2_500_000_000 }));
  assert.ok(!isOneOf(ALERT_METRICS, "Price"));
  assert.ok(!isOneOf(ALERT_FREQUENCIES, undefined));
});

test("alert changes carry the session, the alert and the body", async () => {
  const seen: Request[] = [];
  const created = await createAlert(respond(201, alert, seen), TOKEN, request);
  assert.ok(created.ok);
  assert.equal(created.data.side, "below");
  assert.equal(seen[0]?.method, "POST");
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${TOKEN}`);
  assert.deepEqual(await seen[0]?.json(), request);

  const edited = await editAlert(respond(200, alert, seen), TOKEN, ALERT, request);
  assert.ok(edited.ok);
  assert.equal(seen[1]?.method, "PUT");
  assert.equal(seen[1]?.url, `https://api.internal/v1/alerts/${ALERT}`);

  const restarted = await restartAlert(respond(200, alert, seen), TOKEN, ALERT);
  assert.ok(restarted.ok);
  assert.equal(seen[2]?.method, "POST");
  assert.equal(seen[2]?.url, `https://api.internal/v1/alerts/${ALERT}/restart`);

  const expired = await restartAlert(
    respond(409, {
      error: { code: "alert_expired", message: "This alert's expiration has passed." },
    }),
    TOKEN,
    ALERT,
  );
  assert.ok(!expired.ok);
  assert.equal(expired.error.code, "alert_expired");

  const deleted = await deleteAlert(respond(204, undefined, seen), TOKEN, ALERT);
  assert.ok(deleted.ok);
  assert.equal(seen[3]?.method, "DELETE");

  await assert.rejects(
    createAlert(respond(201, { ...alert, status: "paused" }), TOKEN, request),
    ApiUnavailableError,
  );
});

test("notifications are a union told apart by kind", () => {
  assert.ok(isNotification(notification) && isAlertNotification(notification));
  assert.ok(isNotification(mention) && isMentionNotification(mention));
  assert.ok(!isMentionNotification(notification));
  // Each kind is held to its own fields, and an unknown kind is refused.
  assert.ok(!isNotification({ ...mention, kind: "alert" }));
  assert.ok(!isNotification({ ...notification, kind: "mention" }));
  assert.ok(!isNotification({ ...mention, kind: "reply" }));
  assert.ok(!isNotification({ ...notification, kind: undefined }));
  assert.ok(!isNotification({ ...mention, excerpt: "" }));
  assert.ok(!isNotification({ ...mention, excerpt: "a".repeat(141) }));
  assert.ok(isNotification({ ...mention, excerpt: "…".repeat(140) }));
  assert.ok(!isNotification({ ...mention, message: 0 }));
  assert.ok(!isNotification({ ...mention, author: { name: "" } }));
  // A trigger always carries its value; a delisting never does.
  const { value: _value, ...withoutValue } = notification;
  assert.ok(!isNotification(withoutValue));
  const delisting = { ...withoutValue, kind: "delisting" };
  assert.ok(isNotification(delisting) && isDelistingNotification(delisting));
  const list = {
    notifications: [mention, notification, delisting],
    unread: { alert: 1, mention: 1, delisting: 1 },
  };
  assert.ok(isNotificationList(list));
  assert.ok(!isNotificationList({ ...list, unread: 2 }));
  assert.ok(!isNotificationList({ ...list, unread: { alert: 1 } }));
});

test("notifications are listed, marked and cleared one by one or all at once", async () => {
  const seen: Request[] = [];
  const page = await getNotifications(
    respond(200, {
      notifications: [mention, notification],
      unread: { alert: 1, mention: 1, delisting: 0 },
    }),
    TOKEN,
  );
  assert.ok(page.ok);
  assert.deepEqual(page.data.unread, { alert: 1, mention: 1, delisting: 0 });
  const [first] = page.data.notifications;
  // The kind narrows the union to its fields.
  assert.equal(first?.kind === "mention" ? first.room_name : first?.instrument, "Lobby");
  await markNotification(respond(204, undefined, seen), TOKEN, 4, { read: true });
  await markNotifications(respond(204, undefined, seen), TOKEN, { read: true, kinds: ["alert"] });
  await deleteNotification(respond(204, undefined, seen), TOKEN, 4);
  await clearNotifications(respond(204, undefined, seen), TOKEN, { kinds: ["alert", "mention"] });
  assert.deepEqual(
    seen.map((request) => `${request.method} ${new URL(request.url).pathname}`),
    [
      "PATCH /v1/notifications/4",
      "PATCH /v1/notifications",
      "DELETE /v1/notifications/4",
      "POST /v1/notifications/clear",
    ],
  );
  assert.deepEqual(await seen[0]?.json(), { read: true });
  assert.deepEqual(await seen[3]?.json(), { kinds: ["alert", "mention"] });
  // Acting on all names the kinds, so ones the person turned off stay as they are.
  assert.equal(isNotificationKindsUpdate({ read: true }), false);
  assert.equal(isNotificationKindsUpdate({ read: true, kinds: [] }), false);
  assert.equal(isNotificationKinds({ kinds: ["bogus"] }), false);
  assert.equal(isNotificationKinds({ kinds: ["mention"] }), true);
});

test("alert checks send the cursor and the version, and validate what changed", async () => {
  const seen: Request[] = [];
  const quiet = await getAlertChanges(
    respond(200, { version: 7, notifications: [], more: false }, seen),
    TOKEN,
    {
      after: 3,
      version: 7,
    },
  );
  assert.ok(quiet.ok);
  assert.equal(seen[0]?.url, "https://api.internal/v1/alerts/changes?after=3&version=7");
  assert.equal(quiet.data.alerts, undefined);
  // A first check, before any notification or version, leaves both out and reads everything.
  const changed = {
    version: 8,
    alerts: [alert],
    notifications: [notification, mention],
    more: false,
  };
  const first = await getAlertChanges(respond(200, changed, seen), TOKEN, {});
  assert.ok(first.ok);
  assert.equal(seen[1]?.url, "https://api.internal/v1/alerts/changes");
  assert.equal(first.data.notifications?.length, 2);
  assert.ok(isAlertChanges(changed));
  assert.ok(!isAlertChanges({ version: -1, notifications: [], more: false }));
  assert.ok(!isAlertChanges({ version: 1, more: false }));
  assert.ok(
    !isAlertChanges({
      version: 1,
      notifications: [],
      more: false,
      alerts: [{ ...alert, id: "x" }],
    }),
  );
});

test("selected alerts are restarted and deleted together", async () => {
  const selection = { alerts: [ALERT] };
  assert.ok(isAlertSelection(selection));
  assert.ok(!isAlertSelection({ alerts: [] }));
  assert.ok(!isAlertSelection({ alerts: Array.from({ length: 101 }, () => ALERT) }));
  assert.ok(!isAlertSelection({ alerts: [ALERT.toUpperCase()] }));
  assert.ok(!isAlertSelection({ alerts: [ALERT], all: true }));

  const seen: Request[] = [];
  const restarted = await restartAlerts(respond(200, { alerts: [alert] }, seen), TOKEN, selection);
  assert.ok(restarted.ok);
  assert.equal(restarted.data.alerts[0]?.status, "active");
  const deleted = await deleteAlerts(respond(204, undefined, seen), TOKEN, selection);
  assert.ok(deleted.ok);
  assert.deepEqual(
    seen.map((request) => `${request.method} ${new URL(request.url).pathname}`),
    ["POST /v1/alerts/restart", "POST /v1/alerts/delete"],
  );
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${TOKEN}`);
  assert.deepEqual(await seen[0]?.json(), selection);
  assert.deepEqual(await seen[1]?.json(), selection);

  await assert.rejects(
    restartAlerts(respond(200, { alerts: [{ ...alert, status: "paused" }] }), TOKEN, selection),
    ApiUnavailableError,
  );
});
