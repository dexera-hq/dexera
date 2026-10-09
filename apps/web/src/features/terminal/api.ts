import {
  type AssistantEvent,
  type AssistantRequest,
  type CandleSeries,
  type InstrumentId,
  type InstrumentList,
  type Interval,
  isAssistantEvent,
  isCandleSeries,
  isInstrumentList,
  isMarketEvent,
  type MarketEvent,
  readEventStream,
} from "@dexera/api-client";
import { errorMessage, WEB_API } from "@/lib/web-api";

const UNREACHABLE = "We couldn't reach Dexera. Check your connection and try again.";

/** A web route answered with an error, or could not be reached (status 0). */
export class RequestFailed extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "RequestFailed";
  }
}

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: "no-store" });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new RequestFailed(UNREACHABLE, 0);
  }
}

async function failure(response: Response): Promise<RequestFailed> {
  const body: unknown = await response.json().catch(() => null);
  return new RequestFailed(errorMessage(body) ?? UNREACHABLE, response.status);
}

async function getJson<T>(
  url: string,
  guard: (value: unknown) => value is T,
  signal?: AbortSignal,
): Promise<T> {
  const response = await send(url, signal ? { signal } : {});
  if (!response.ok) throw await failure(response);
  const body: unknown = await response.json().catch(() => null);
  if (!guard(body)) throw new RequestFailed(UNREACHABLE, response.status);
  return body;
}

export function fetchInstruments(signal?: AbortSignal): Promise<InstrumentList> {
  return getJson(WEB_API.marketInstruments, isInstrumentList, signal);
}

export type CandleRequest = {
  instrument: InstrumentId;
  interval: Interval;
  limit: number;
  beforeMs?: number;
};

export function fetchCandles(
  { instrument, interval, limit, beforeMs }: CandleRequest,
  signal?: AbortSignal,
): Promise<CandleSeries> {
  const query = new URLSearchParams({ instrument, interval, limit: String(limit) });
  if (beforeMs !== undefined) query.set("before_ms", String(beforeMs));
  return getJson(`${WEB_API.marketCandles}?${query}`, isCandleSeries, signal);
}

async function openStream(url: string, init: RequestInit): Promise<ReadableStream<Uint8Array>> {
  const response = await send(url, {
    ...init,
    headers: { Accept: "text/event-stream", ...init.headers },
  });
  const type = response.headers.get("content-type") ?? "";
  if (response.ok && type.startsWith("text/event-stream") && response.body) return response.body;
  if (response.ok) {
    await response.body?.cancel();
    throw new RequestFailed(UNREACHABLE, 502);
  }
  throw await failure(response);
}

/** Live updates until the server ends the stream (about ten minutes) or `signal` aborts. */
export async function* marketEvents(
  instrument: InstrumentId,
  interval: Interval,
  signal: AbortSignal,
): AsyncGenerator<MarketEvent> {
  const query = new URLSearchParams({ instrument, interval });
  yield* readEventStream(
    await openStream(`${WEB_API.marketStream}?${query}`, { signal }),
    isMarketEvent,
  );
}

/** One streamed assistant reply. The session cookie authenticates it. */
export async function* assistantEvents(
  request: AssistantRequest,
  signal: AbortSignal,
): AsyncGenerator<AssistantEvent> {
  const body = await openStream(WEB_API.assistant, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  yield* readEventStream(body, isAssistantEvent);
}
