import type { components, operations, paths } from "./generated/openapi";
import {
  validateAssistantEvent,
  validateAssistantRequest,
  validateCandleSeries,
  validateEmailCodeAccepted,
  validateEmailCodeRequest,
  validateErrorResponse,
  validateHealthResponse,
  validateInstrumentId,
  validateInstrumentList,
  validateMarketEvent,
  validateSessionCreated,
  validateSessionRequest,
  validateSessionResponse,
  validateSessionToken,
} from "./generated/validators.js";

type Schemas = components["schemas"];
export type Account = Schemas["Account"];
export type HealthResponse = Schemas["HealthResponse"];
export type EmailCodeRequest = Schemas["EmailCodeRequest"];
export type EmailCodeAccepted = Schemas["EmailCodeAccepted"];
export type SessionRequest = Schemas["SessionRequest"];
export type SessionCreated = Schemas["SessionCreated"];
export type SessionResponse = Schemas["SessionResponse"];
export type SessionToken = Schemas["SessionToken"];
export type ApiErrorBody = Schemas["ErrorResponse"]["error"];
export type ApiErrorCode = ApiErrorBody["code"];
export type InstrumentId = Schemas["InstrumentId"];
export type Instrument = Schemas["Instrument"];
export type InstrumentList = Schemas["InstrumentList"];
export type DataSource = InstrumentList["source"];
export type Interval = Schemas["CandleSeries"]["interval"];
export type Candle = Schemas["Candle"];
export type CandleSeries = Schemas["CandleSeries"];
export type Ticker = Schemas["Ticker"];
export type MarketEvent = Schemas["MarketEvent"];
export type AssistantRequest = Schemas["AssistantRequest"];
export type AssistantAttachment = Schemas["AssistantAttachment"];
export type ChatMessage = Schemas["ChatMessage"];
export type Citation = Schemas["Citation"];
export type ToolCall = Schemas["ToolCall"];
export type AssistantEvent = Schemas["AssistantEvent"];

/** Every candle interval the API accepts, shortest first. */
export const INTERVALS = [
  "1m",
  "5m",
  "15m",
  "1h",
  "4h",
  "1d",
] as const satisfies readonly Interval[];
// Fails to compile when the contract adds an interval this list lacks.
const allIntervals: Exclude<Interval, (typeof INTERVALS)[number]> extends never ? true : false =
  true;
void allIntervals;

/** The API reads the visitor's IP address from this header for per-client rate limits. */
const CLIENT_HEADER = "x-dexera-client" satisfies keyof NonNullable<
  operations["request_code"]["parameters"]["header"]
>;

/**
 * How requests reach the Rust API: an HTTP origin locally, or a Cloudflare service
 * binding's `fetch` in production. `baseUrl` is then only used to build request URLs.
 */
export type ApiTransport = {
  baseUrl: string;
  fetch?: (input: Request) => Promise<Response>;
};

export type RequestOptions = { signal?: AbortSignal };

/** The API answered with a documented error. Its message is safe to show to people. */
export type ApiFailure = { ok: false; status: number; error: ApiErrorBody };
export type ApiResult<T> = { ok: true; status: number; data: T } | ApiFailure;

/** Transport failures and responses that do not match the contract. */
export class ApiUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ApiUnavailableError";
  }
}

type Guard<T> = (value: unknown) => value is T;

// Contract guards for values that cross a trust boundary outside this client.
export const isEmailCodeRequest: Guard<EmailCodeRequest> = validateEmailCodeRequest;
export const isSessionRequest: Guard<SessionRequest> = validateSessionRequest;
export const isSessionResponse: Guard<SessionResponse> = validateSessionResponse;
export const isSessionToken: Guard<SessionToken> = validateSessionToken;
export const isEmailCodeAccepted: Guard<EmailCodeAccepted> = validateEmailCodeAccepted;
export const isErrorResponse: Guard<{ error: ApiErrorBody }> = validateErrorResponse;
export const isInstrumentId: Guard<InstrumentId> = validateInstrumentId;
export const isAssistantRequest: Guard<AssistantRequest> = validateAssistantRequest;
export const isMarketEvent: Guard<MarketEvent> = validateMarketEvent;
export const isAssistantEvent: Guard<AssistantEvent> = validateAssistantEvent;
export const isInstrumentList: Guard<InstrumentList> = validateInstrumentList;
export const isCandleSeries: Guard<CandleSeries> = validateCandleSeries;

export function isInterval(value: unknown): value is Interval {
  return INTERVALS.some((interval) => interval === value);
}

function parse<T>(guard: Guard<T>, value: unknown, name: string): T {
  if (!guard(value)) throw new ApiUnavailableError(`The API returned an invalid ${name}.`);
  return value;
}

export function parseHealthResponse(value: unknown): HealthResponse {
  return parse(validateHealthResponse, value, "health response");
}

type Method = "GET" | "POST" | "DELETE";

type Query = Record<string, string | number | undefined>;

async function send(
  transport: ApiTransport,
  method: Method,
  path: keyof paths,
  {
    signal,
    headers = {},
    body,
    query = {},
    accept = "application/json",
  }: RequestOptions & {
    headers?: Record<string, string>;
    body?: unknown;
    query?: Query;
    accept?: string;
  },
): Promise<Response> {
  const url = new URL(path, transport.baseUrl);
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(name, String(value));
  }
  const request = new Request(url, {
    method,
    cache: "no-store",
    signal: signal ?? AbortSignal.timeout(10_000),
    headers: {
      Accept: accept,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  try {
    return await (transport.fetch ?? fetch)(request);
  } catch (error) {
    throw new ApiUnavailableError("The API could not be reached.", { cause: error });
  }
}

const bearer = (token: SessionToken) => ({ Authorization: `Bearer ${token}` });

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throw new ApiUnavailableError("The API returned a body that is not JSON.", { cause: error });
  }
}

async function result<T>(
  response: Response,
  expected: number,
  guard: Guard<T>,
  name: string,
): Promise<ApiResult<T>> {
  const body = response.status === 204 ? undefined : await json(response);
  if (response.status === expected) {
    return { ok: true, status: response.status, data: parse(guard, body, name) };
  }
  if (isErrorResponse(body)) {
    return { ok: false, status: response.status, error: body.error };
  }
  throw new ApiUnavailableError(`The API request failed (${response.status}).`);
}

/** `/readyz` also checks configuration and the database; `/healthz` checks liveness only. */
export async function getHealth(
  transport: ApiTransport,
  { path = "/healthz", signal }: RequestOptions & { path?: "/healthz" | "/readyz" } = {},
): Promise<HealthResponse> {
  const response = await send(transport, "GET", path, {
    signal: signal ?? AbortSignal.timeout(3_000),
  });
  if (!response.ok) {
    throw new ApiUnavailableError(`API health request failed (${response.status}).`);
  }
  return parseHealthResponse(await json(response));
}

/** Emails a sign-in code. `client` is the visitor IP, used only for rate limiting. */
export async function requestEmailCode(
  transport: ApiTransport,
  { client, ...body }: EmailCodeRequest & { client?: string | undefined },
  options: RequestOptions = {},
): Promise<ApiResult<EmailCodeAccepted>> {
  const response = await send(transport, "POST", "/v1/auth/email-codes", {
    ...options,
    headers: client ? { [CLIENT_HEADER]: client } : {},
    body,
  });
  return result(response, 202, validateEmailCodeAccepted, "code response");
}

export async function createSession(
  transport: ApiTransport,
  body: SessionRequest,
  options: RequestOptions = {},
): Promise<ApiResult<SessionCreated>> {
  const response = await send(transport, "POST", "/v1/auth/session", { ...options, body });
  return result(response, 201, validateSessionCreated, "session response");
}

export async function getSession(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<SessionResponse>> {
  const response = await send(transport, "GET", "/v1/auth/session", {
    ...options,
    headers: bearer(token),
  });
  return result(response, 200, validateSessionResponse, "session response");
}

export async function deleteSession(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "DELETE", "/v1/auth/session", {
    ...options,
    headers: bearer(token),
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(response, 204, empty, "sign out response");
}

export async function getInstruments(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<InstrumentList>> {
  const response = await send(transport, "GET", "/v1/market/instruments", {
    ...options,
    headers: bearer(token),
  });
  return result(response, 200, validateInstrumentList, "instrument list");
}

export type CandleQuery = {
  instrument: InstrumentId;
  interval: Interval;
  limit?: number | undefined;
  /** Only candles that open before this time, to page back through history. */
  before_ms?: number | undefined;
};

export async function getCandles(
  transport: ApiTransport,
  token: SessionToken,
  query: CandleQuery,
  options: RequestOptions = {},
): Promise<ApiResult<CandleSeries>> {
  const response = await send(transport, "GET", "/v1/market/candles", {
    ...options,
    headers: bearer(token),
    query,
  });
  return result(response, 200, validateCandleSeries, "candle series");
}

/** How long a stream may take to start answering; once it does, only `signal` ends it. */
const STREAM_CONNECT_TIMEOUT_MS = 10_000;

/**
 * Opens a server-sent event stream. Resolves with the raw body once the API answers 200 with
 * an event stream; events are validated by `readEventStream` where they are consumed.
 */
async function openStream(
  transport: ApiTransport,
  method: Method,
  path: keyof paths,
  {
    signal,
    ...options
  }: RequestOptions & { headers?: Record<string, string>; body?: unknown; query?: Query },
): Promise<ApiResult<ReadableStream<Uint8Array>>> {
  const connecting = new AbortController();
  const timer = setTimeout(() => connecting.abort(), STREAM_CONNECT_TIMEOUT_MS);
  let response: Response;
  try {
    response = await send(transport, method, path, {
      ...options,
      accept: "text/event-stream",
      signal: signal ? AbortSignal.any([signal, connecting.signal]) : connecting.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  const type = response.headers.get("content-type") ?? "";
  if (response.status === 200 && type.startsWith("text/event-stream") && response.body) {
    return { ok: true, status: 200, data: response.body };
  }
  if (response.status === 200) {
    await response.body?.cancel();
    throw new ApiUnavailableError("The API did not return an event stream.");
  }
  const body = await json(response);
  if (isErrorResponse(body)) return { ok: false, status: response.status, error: body.error };
  throw new ApiUnavailableError(`The API request failed (${response.status}).`);
}

export type StreamQuery = { instrument: InstrumentId; interval: Interval };

/** Live candle and ticker updates; read them with `readEventStream(body, isMarketEvent)`. */
export function openMarketStream(
  transport: ApiTransport,
  token: SessionToken,
  query: StreamQuery,
  options: RequestOptions = {},
): Promise<ApiResult<ReadableStream<Uint8Array>>> {
  return openStream(transport, "GET", "/v1/market/stream", {
    ...options,
    headers: bearer(token),
    query,
  });
}

/** A streamed assistant reply; read it with `readEventStream(body, isAssistantEvent)`. */
export function requestAssistantReply(
  transport: ApiTransport,
  token: SessionToken,
  body: AssistantRequest,
  options: RequestOptions = {},
): Promise<ApiResult<ReadableStream<Uint8Array>>> {
  return openStream(transport, "POST", "/v1/assistant/replies", {
    ...options,
    headers: bearer(token),
    body,
  });
}

/**
 * Parses a server-sent event stream and yields each `data:` payload that satisfies `guard`.
 * A payload that is not JSON or breaks the contract ends the stream with ApiUnavailableError.
 */
export async function* readEventStream<T>(
  stream: ReadableStream<Uint8Array>,
  guard: Guard<T>,
): AsyncGenerator<T, void, undefined> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  let finished = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        finished = true;
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.search(/\r\n|\r|\n/);
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + (buffer.startsWith("\r\n", newline) ? 2 : 1));
        if (line === "") {
          if (data.length > 0) yield parseEvent(data.join("\n"), guard);
          data = [];
        } else if (line.startsWith("data:")) {
          data.push(line.slice(line.startsWith("data: ") ? 6 : 5));
        }
        // Comments, `retry:`, `event:` and `id:` lines carry nothing this client uses.
        newline = buffer.search(/\r\n|\r|\n/);
      }
    }
  } finally {
    // Ends the connection only when the consumer stops early or an event was invalid.
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function parseEvent<T>(text: string, guard: Guard<T>): T {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new ApiUnavailableError("The API sent an event that is not JSON.", { cause: error });
  }
  return parse(guard, value, "event");
}
