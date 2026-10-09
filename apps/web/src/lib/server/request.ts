import { API_LIMITS } from "@dexera/api-client";
import { type Domain, forbidden, invalidRequest, unavailableResponse } from "./responses";

type Handler = (request: Request) => Promise<Response>;

/**
 * True when a state-changing request comes from this site. Browsers always send Origin on
 * POST and DELETE; it must name the host the browser connected to (the Host header, not
 * Next's internal request URL).
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Cloudflare sets this header; clients cannot override it. Absent in local development. */
export function clientAddress(request: Request): string | undefined {
  return request.headers.get("cf-connecting-ip")?.trim() || undefined;
}

/**
 * Wraps a route handler. Any thrown failure (API unreachable, contract violation) becomes a
 * logged, user-safe 503 in the domain's words; a failure because the visitor left is not an
 * outage and goes unlogged. State-changing routes set `sameOrigin`, which refuses cross-site
 * requests first.
 */
export function apiRoute(
  { event, domain, sameOrigin = false }: { event: string; domain: Domain; sameOrigin?: boolean },
  handler: Handler,
): Handler {
  return async (request) => {
    if (sameOrigin && !isSameOrigin(request)) return forbidden();
    try {
      return await handler(request);
    } catch {
      return unavailableResponse(domain, request.signal.aborted ? undefined : event);
    }
  };
}

/** Reads a JSON body of at most `maxBytes` that satisfies `guard`, or returns undefined. */
async function readJson<T>(
  request: Request,
  guard: (value: unknown) => value is T,
  maxBytes: number,
): Promise<T | undefined> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return undefined;
  }
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) return undefined;
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return guard(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Runs `handler` with a JSON body that satisfies `guard`, or answers 400. Bodies are bounded
 * like the API's: its default limit unless the route passes its own.
 */
export async function withJson<T>(
  request: Request,
  guard: (value: unknown) => value is T,
  handler: (body: T) => Promise<Response>,
  maxBytes: number = API_LIMITS.body_bytes,
): Promise<Response> {
  const body = await readJson(request, guard, maxBytes);
  return body === undefined ? invalidRequest() : handler(body);
}
