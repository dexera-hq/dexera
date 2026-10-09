import { forbidden, invalidRequest, unavailableResponse } from "./responses";

/** Auth bodies hold an address and a code; larger bodies pass their own limit. */
const MAX_BODY_BYTES = 2048;

/**
 * Rejects cross-site state changes. Browsers always send Origin on POST and DELETE; it must
 * name the host the browser connected to (the Host header, not Next's internal request URL).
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

/** Reads a small JSON body that satisfies `guard`, or returns undefined. */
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
 * Wraps a state-changing route: refuses cross-site requests and turns any thrown failure
 * (API unreachable, contract violation) into a logged, user-safe 503.
 */
export function sameOriginRoute(
  event: string,
  handler: (request: Request) => Promise<Response>,
  unavailable?: string,
): (request: Request) => Promise<Response> {
  return async (request) => {
    if (!isSameOrigin(request)) return forbidden();
    try {
      return await handler(request);
    } catch {
      return unavailableResponse(event, unavailable);
    }
  };
}

/** Runs `handler` with a small JSON body that satisfies `guard`, or answers 400. */
export async function withJson<T>(
  request: Request,
  guard: (value: unknown) => value is T,
  handler: (body: T) => Promise<Response>,
  maxBytes = MAX_BODY_BYTES,
): Promise<Response> {
  const body = await readJson(request, guard, maxBytes);
  return body === undefined ? invalidRequest() : handler(body);
}
