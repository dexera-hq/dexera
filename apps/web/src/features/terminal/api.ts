import {
  type AssistantEvent,
  type AssistantRequest,
  type CandleQuery,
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
import { WEB_API } from "@/lib/web-api";
import { webJson, webStream, withQuery } from "@/lib/web-client";

export function fetchInstruments(signal?: AbortSignal): Promise<InstrumentList> {
  return webJson(WEB_API.marketInstruments, isInstrumentList, { signal });
}

export function fetchCandles(query: CandleQuery, signal?: AbortSignal): Promise<CandleSeries> {
  return webJson(withQuery(WEB_API.marketCandles, query), isCandleSeries, { signal });
}

/** Live updates until the server ends the stream (about ten minutes) or `signal` aborts. */
export async function* marketEvents(
  instrument: InstrumentId,
  interval: Interval,
  signal: AbortSignal,
): AsyncGenerator<MarketEvent> {
  const path = withQuery(WEB_API.marketStream, { instrument, interval });
  yield* readEventStream(await webStream(path, { signal }), isMarketEvent);
}

/** One streamed assistant reply. The session cookie authenticates it. */
export async function* assistantEvents(
  request: AssistantRequest,
  signal: AbortSignal,
): AsyncGenerator<AssistantEvent> {
  const body = await webStream(WEB_API.assistant, { method: "POST", json: request, signal });
  yield* readEventStream(body, isAssistantEvent);
}
