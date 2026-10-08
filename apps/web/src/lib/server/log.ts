/**
 * One JSON line per event for Workers observability. Fields must be safe to retain: event
 * names, routes and status codes only, never emails, codes, tokens or upstream bodies.
 */
export function logEvent(event: string, fields: Record<string, string | number> = {}) {
  console.error(JSON.stringify({ event, ...fields }));
}
