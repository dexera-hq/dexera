import type { Alert } from "@dexera/api-client";

/** Mutation responses and stream snapshots may arrive in either order. Trigger history never
 * decreases, including when two writes share a millisecond. Keep the newest complete record. */
export function newestAlert(current: Alert | undefined, incoming: Alert): Alert {
  return current &&
    (current.updated_at > incoming.updated_at || current.trigger_count > incoming.trigger_count)
    ? current
    : incoming;
}

/** A snapshot owns membership and order; late records cannot roll back alerts already seen. */
export function alertSnapshot(current: readonly Alert[] | null, incoming: readonly Alert[]) {
  const byId = new Map(current?.map((alert) => [alert.id, alert]));
  return incoming.map((alert) => newestAlert(byId.get(alert.id), alert));
}
