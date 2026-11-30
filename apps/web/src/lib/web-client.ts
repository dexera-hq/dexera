import {
  type ErrorBody,
  type ErrorCode,
  isErrorResponse,
  type Query,
  queryParams,
  withTimeout,
} from "@dexera/api-client";
import { sleep, withJitter } from "./sleep";
import { retryText } from "./time";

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
    /** How long the API asks to wait before trying again. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "RequestFailed";
  }
}

/** The failure an API error describes, in an error response or a stream's last event. */
export function requestFailure(error: ErrorBody, status: number): RequestFailed {
  const seconds = error.retry_after_seconds;
  return new RequestFailed(error.message, status, error.code, seconds ? seconds * 1000 : undefined);
}

/** Said for a refusal at the edge, which answers before the API with a page of its own. */
const EDGE_REFUSED = "Too many requests from your network.";
/** How long the edge refuses for (`scripts/firewall.mjs`), when it does not say. */
const EDGE_BLOCK_MS = 10_000;

/** The failure for an error response, in its own words when it has them. */
function failure(body: unknown, response: Response): RequestFailed {
  const { status } = response;
  if (isErrorResponse(body)) return requestFailure(body.error, status);
  if (status !== 429) return new RequestFailed(UNREACHABLE, status);
  const wait = Number(response.headers.get("retry-after")) * 1_000 || EDGE_BLOCK_MS;
  return new RequestFailed(EDGE_REFUSED, status, "rate_limited", wait);
}

/** True when a request failed for want of a live session: the person must sign in again. */
export function isSignedOut(error: unknown): boolean {
  return error instanceof RequestFailed && error.status === 401;
}

/** The failed request's error code, when its route answered with one. */
export function errorCode(error: unknown): ErrorCode | undefined {
  return error instanceof RequestFailed ? error.code : undefined;
}

/** True when a limit refused the request: nothing was done, and it may go again after a wait. */
export function isRateLimited(error: unknown): error is RequestFailed {
  return error instanceof RequestFailed && error.code === "rate_limited";
}

/** How long the API asked to wait, at least a second so nothing retries in a tight loop; 0 when it
 *  asked for nothing. */
export function retryAfter(error: unknown): number {
  const wait = error instanceof RequestFailed ? (error.retryAfterMs ?? 0) : 0;
  return wait || (isRateLimited(error) ? 1_000 : 0);
}

/** True when the route refused the request itself (a 4xx), so sending it again will not help. One
 *  a limit refused is fine later. */
export function isRefused(error: unknown): error is RequestFailed {
  return (
    error instanceof RequestFailed &&
    error.status >= 400 &&
    error.status < 500 &&
    !isRateLimited(error)
  );
}

/** The message to show for a failed request: the route's own, with when a limit ends, or a generic
 *  one. Where the message can tick, show a `Cooldown` instead. */
export function failureMessage(error: unknown, fallback = UNREACHABLE): string {
  if (isRateLimited(error)) return `${error.message} ${retryText(retryAfter(error))}`;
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
  /** Whether a short limit is waited out and the request sent again: by default all but a POST,
   *  which might do its work at a moment the person no longer expects. */
  patient?: boolean;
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

/** The longest wait a request sits out by itself; past it the page says so instead. */
const PATIENT_MS = 10_000;

/** True when a limit refused the request for a wait short enough that the page says nothing. */
export const isBriefLimit = (error: unknown) =>
  isRateLimited(error) && retryAfter(error) <= PATIENT_MS;

const PATIENT_RETRIES = 2;

/**
 * Runs `request`, which changes nothing or is safe to repeat, again after a limit's wait. By
 * default only while that is short, and twice; `forever` is for what the page cannot show without.
 */
export async function patiently<T>(
  request: () => Promise<T>,
  signal: AbortSignal = new AbortController().signal,
  forever = false,
): Promise<T> {
  for (let retries = 0; ; retries += 1) {
    try {
      return await request();
    } catch (error) {
      const wait = retryAfter(error);
      const patient = forever || (wait <= PATIENT_MS && retries < PATIENT_RETRIES);
      if (!isRateLimited(error) || !patient) throw error;
      await sleep(withJitter(wait), signal);
      signal.throwIfAborted();
    }
  }
}

/**
 * Requests a route and returns its body when it answers `expect` with a body that satisfies
 * `guard`. Anything else throws `RequestFailed` with the route's user-safe message. A `patient`
 * request that a limit refused waits and goes again by itself while the wait is short.
 */
export function webJson<T>(
  path: string,
  guard: (value: unknown) => value is T,
  request: WebRequest & { expect?: number } = {},
): Promise<T> {
  const send = () => exchange(path, guard, request);
  const { patient = request.method !== "POST" } = request;
  return patient ? patiently(send, request.signal) : send();
}

async function exchange<T>(
  path: string,
  guard: (value: unknown) => value is T,
  { expect = 200, ...request }: WebRequest & { expect?: number },
): Promise<T> {
  const response = await webFetch(path, request);
  const body = await readJson(response, request.signal);
  if (response.status === expect && guard(body)) return body;
  throw failure(body, response);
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
  throw failure(body, response);
}
