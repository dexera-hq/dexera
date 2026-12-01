import { API_LIMITS } from "@dexera/api-client";
import { type Domain, forbidden, invalidRequest, unavailableResponse } from "./responses";

/** A route handler; dynamic routes also receive their segments as `context.params`. */
type Handler<Context> = (request: Request, context: Context) => Promise<Response>;

/**
 * An integer query parameter within [min, max]: undefined when absent, null when malformed or
 * out of range.
 */
export function integerParam(
  value: string | null,
  min: number,
  max: number,
): number | null | undefined {
  if (value === null) return undefined;
  if (!/^\d{1,16}$/.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

/** A path segment naming a serial id (a message or a notification): a positive safe integer, or
 *  undefined for anything else, which names nothing, as the API answers. */
export function serialParam(value: string): number | undefined {
  const id = Number(value);
  return /^[1-9][0-9]*$/.test(value) && Number.isSafeInteger(id) ? id : undefined;
}

/**
 * A stream's `after` cursor, the only parameter it takes, from `min` up: undefined when absent,
 * null when malformed, out of range or beside another parameter.
 */
export function cursorParam(url: URL, min: number): number | null | undefined {
  const after = integerParam(url.searchParams.get("after"), min, Number.MAX_SAFE_INTEGER);
  return onlyParams(url, ["after"]) ? after : null;
}

/**
 * A list's `before` cursor, beside the parameters in `others`: undefined when absent, null when
 * malformed or beside another parameter.
 */
export function beforeParam(url: URL, others: readonly string[] = []): number | null | undefined {
  const before = integerParam(url.searchParams.get("before"), 1, Number.MAX_SAFE_INTEGER);
  return onlyParams(url, ["before", ...others]) ? before : null;
}

/** True when the query holds no parameter outside `names`. */
export function onlyParams(url: URL, names: readonly string[]): boolean {
  return [...url.searchParams.keys()].every((name) => names.includes(name));
}

/**
 * True when a state-changing request comes from this site. Browsers always send Origin on
 * POST, PUT and DELETE; it must name the host the browser connected to (the Host header, not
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

/**
 * Wraps a route handler. Any thrown failure (API unreachable, contract violation) becomes a
 * logged, user-safe 503 in the domain's words; a failure because the visitor left is not an
 * outage and goes unlogged. State-changing routes set `sameOrigin`, which refuses cross-site
 * requests first.
 */
export function apiRoute<Context = unknown>(
  { event, domain, sameOrigin = false }: { event: string; domain: Domain; sameOrigin?: boolean },
  handler: Handler<Context>,
): Handler<Context> {
  return async (request, context) => {
    if (sameOrigin && !isSameOrigin(request)) return forbidden();
    try {
      return await handler(request, context);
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
