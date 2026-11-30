import {
  type ErrorBody,
  type ErrorCode,
  isErrorResponse,
  type Query,
  queryParams,
  withTimeout,
} from "@dexera/api-client";

/** Shown when a web route cannot be reached or answers with something unexpected. */
export const UNREACHABLE = "We couldn't reach Dexera. Check your connection and try again.";

/** A web route answered with an error, or could not be reached (status 0). */
export class RequestFailed extends Error {
  constructor(
    /** Safe to show to people. */
    message: string,
    readonly status: number,
    /** The error's code, when the route answered with one. */
    readonly code?: ErrorCode,
  ) {
    super(message);
    this.name = "RequestFailed";
  }
}

/** The failure an API error describes, in an error response or a stream's last event. */
export function requestFailure(error: ErrorBody, status: number): RequestFailed {
  return new RequestFailed(error.message, status, error.code);
}

/** The failure for an error response's body, in its own words when it has them. */
function failure(body: unknown, status: number): RequestFailed {
  return isErrorResponse(body)
    ? requestFailure(body.error, status)
    : new RequestFailed(UNREACHABLE, status);
}

/** True when a request failed for want of a live session: the person must sign in again. */
export function isSignedOut(error: unknown): boolean {
  return error instanceof RequestFailed && error.status === 401;
}

/** The failed request's error code, when its route answered with one. */
export function errorCode(error: unknown): ErrorCode | undefined {
  return error instanceof RequestFailed ? error.code : undefined;
}

/** True when the route refused the request itself (a 4xx), so sending it again will not help. */
export function isRefused(error: unknown): error is RequestFailed {
  return error instanceof RequestFailed && error.status >= 400 && error.status < 500;
}

/** The message to show for a failed request: the route's own, or a generic one. */
export function failureMessage(error: unknown, fallback = UNREACHABLE): string {
  return error instanceof RequestFailed ? error.message : fallback;
}

/** How long a route may take, body included. Longer than the API's own bound, so its 503 wins. */
const REQUEST_TIMEOUT_MS = 15_000;

export type WebRequest = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Sent as a JSON body. */
  json?: unknown;
  /** The caller's own abort. */
  signal?: AbortSignal | undefined;
  /** When the request gives up, body included: `REQUEST_TIMEOUT_MS` unless set; null never. */
  timeoutMs?: number | null;
  accept?: string;
};

/** A route path with its query; parameters that are `undefined` are left out. */
export function withQuery(path: string, query: Query): string {
  const params = queryParams(query);
  return params.size ? `${path}?${params}` : path;
}

/**
 * Sends a request to one of the application's own routes (`WEB_API`). A network failure or
 * timeout becomes `RequestFailed` with status 0; the caller's own abort is rethrown as it is.
 */
export async function webFetch(
  path: string,
  { method = "GET", json, signal, accept, timeoutMs = REQUEST_TIMEOUT_MS }: WebRequest = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accept) headers.Accept = accept;
  if (json !== undefined) headers["Content-Type"] = "application/json";
  try {
    return await fetch(path, {
      method,
      cache: "no-store",
      headers,
      signal: withTimeout(signal, timeoutMs) ?? null,
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new RequestFailed(UNREACHABLE, 0);
  }
}

/**
 * The response body as JSON, or null when it is not JSON. Reading the body to the end
 * finishes the exchange, so a navigation right after cannot abort it.
 */
async function readJson(response: Response, signal: AbortSignal | undefined): Promise<unknown> {
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new RequestFailed(UNREACHABLE, 0);
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Requests a route and returns its body when it answers `expect` with a body that satisfies
 * `guard`. Anything else throws `RequestFailed` with the route's user-safe message.
 */
export async function webJson<T>(
  path: string,
  guard: (value: unknown) => value is T,
  { expect = 200, ...request }: WebRequest & { expect?: number } = {},
): Promise<T> {
  const response = await webFetch(path, request);
  const body = await readJson(response, request.signal);
  if (response.status === expect && guard(body)) return body;
  throw failure(body, response.status);
}

/** Requests a route that answers 204 with no body. Anything else throws `RequestFailed`. */
export async function webEmpty(path: string, request: WebRequest = {}): Promise<void> {
  await webJson(path, (body): body is null => body === null, { ...request, expect: 204 });
}

/** Opens a route's event stream; read it with `readEventStream` and the event's guard. */
export async function webStream(
  path: string,
  request: WebRequest = {},
): Promise<ReadableStream<Uint8Array>> {
  // Streams run until the server ends them or the caller aborts.
  const response = await webFetch(path, {
    ...request,
    accept: "text/event-stream",
    timeoutMs: null,
  });
  const type = response.headers.get("content-type") ?? "";
  if (response.ok && type.startsWith("text/event-stream") && response.body) return response.body;
  if (response.ok) {
    await response.body?.cancel();
    throw new RequestFailed(UNREACHABLE, 502);
  }
  const body = await readJson(response, request.signal);
  throw failure(body, response.status);
}
