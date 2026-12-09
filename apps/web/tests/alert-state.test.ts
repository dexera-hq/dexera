import assert from "node:assert/strict";
import test from "node:test";
import type { Alert } from "@dexera/api-client";
import { alertSnapshot, lapsedAlerts, newestAlert } from "../src/features/alerts/alert-state";

const restarted: Alert = {
  id: "00000000-0000-4000-8000-000000000001",
  instrument: "BTC-PERP",
  metric: "price",
  condition: "above",
  frequency: "once",
  level: 1,
  status: "active",
  trigger_count: 1,
  created_at: 1_800_000_000_000,
  updated_at: 1_800_000_000_100,
};
const triggered: Alert = {
  ...restarted,
  status: "triggered",
  trigger_count: 2,
  updated_at: restarted.updated_at + 1,
  last_triggered_at: restarted.updated_at + 1,
  last_value: 50_000,
};

test("a late restart response cannot undo a trigger already received from SSE", () => {
  assert.equal(newestAlert(triggered, restarted), triggered);
  assert.equal(newestAlert(restarted, triggered), triggered);
  assert.equal(
    newestAlert({ ...triggered, updated_at: restarted.updated_at }, restarted).status,
    "triggered",
  );
  assert.equal(newestAlert(undefined, restarted), restarted);
});

test("a newer edit replaces the definition while preserving its trigger history", () => {
  const edited: Alert = {
    ...triggered,
    status: "active",
    level: 10_000_000,
    updated_at: triggered.updated_at + 1,
  };
  assert.equal(newestAlert(triggered, edited), edited);
  assert.equal(newestAlert(edited, triggered), edited);
});

test("snapshots keep server membership and ordering without rolling back newer local records", () => {
  const another: Alert = { ...restarted, id: "00000000-0000-4000-8000-000000000002" };
  assert.deepEqual(alertSnapshot([triggered, another], [another, restarted]), [another, triggered]);
  assert.deepEqual(alertSnapshot([triggered, another], [restarted]), [triggered]);
  assert.deepEqual(alertSnapshot([triggered], []), []);
  assert.deepEqual(alertSnapshot(null, [restarted]), [restarted]);
});

test("a running alert past its expiration reads as expired before the job writes it", () => {
  const expiresAt = restarted.updated_at + 60_000;
  const expiring: Alert = { ...restarted, expires_at: expiresAt };
  const alerts = [expiring, triggered];
  assert.equal(lapsedAlerts(alerts, expiresAt - 1), alerts);
  const lapsed = lapsedAlerts(alerts, expiresAt);
  assert.deepEqual(
    lapsed.map(({ status }) => status),
    ["expired", "triggered"],
  );
  assert.equal(lapsed[1], triggered);
});
