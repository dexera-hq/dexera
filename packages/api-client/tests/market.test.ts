import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import {
  type ApiTransport,
  ApiUnavailableError,
  getCandles,
  getInstruments,
  getMarketLogo,
  isAssistantEvent,
  isAssistantRequest,
  isInstrumentId,
  isInstrumentList,
  isInterval,
  isMarketEvent,
  openMarketStream,
  queryParams,
  readEventStream,
  requestAssistantReply,
  withTimeout,
} from "../src/index";

setFlagsFromString("--expose-gc");
const collectGarbage: () => void = runInNewContext("gc");

const TOKEN = "t".repeat(43);
const candle = { time_ms: 1_800_000_000_000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 };
const ticker = {
  time_ms: 1_800_000_000_000,
  last: 1.5,
  open_24h: 1,
  high_24h: 2,
  low_24h: 0.5,
  volume_24h: 30,
};

function respond(response: () => Response, seen: Request[] = []): ApiTransport {
  return {
    baseUrl: "https://api.internal",
    fetch: async (request) => {
      seen.push(request);
      return response();
    },
  };
}

const jsonResponse = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

const eventStream = (chunks: string[]) => () =>
  new Response(streamOf(chunks), {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) items.push(item);
  return items;
}

test("candle requests send their query and validate the series", async () => {
  const seen: Request[] = [];
  const series = { instrument: "BTC-PERP", interval: "1h", candles: [candle], source: "simulated" };
  const result = await getCandles(respond(jsonResponse(200, series), seen), TOKEN, {
    instrument: "BTC-PERP",
    interval: "1h",
    limit: 50,
    before_ms: undefined,
  });
  assert.deepEqual(result, { ok: true, status: 200, data: series });
  assert.equal(
    seen[0]?.url,
    "https://api.internal/v1/market/candles?instrument=BTC-PERP&interval=1h&limit=50",
  );
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${TOKEN}`);
  await assert.rejects(
    getCandles(
      respond(jsonResponse(200, { ...series, candles: [{ ...candle, open: "1" }] })),
      TOKEN,
      {
        instrument: "BTC-PERP",
        interval: "1h",
      },
    ),
    ApiUnavailableError,
  );
});

test("documented market errors pass through", async () => {
  const error = { error: { code: "unknown_instrument", message: "That market is not available." } };
  assert.deepEqual(await getInstruments(respond(jsonResponse(404, error)), TOKEN), {
    ok: false,
    status: 404,
    error: error.error,
  });
});

test("streams parse split, multi-line and commented events", async () => {
  const perpetualTicker = {
    ...ticker,
    perpetual: {
      mark: 1.51,
      oracle: 1.5,
      funding_rate: 0.000125,
      next_funding_ms: 1_800_003_600_000,
      open_interest: 2_500_000_000,
      max_leverage: 40,
    },
  };
  const update = JSON.stringify({ type: "update", candle, ticker: perpetualTicker });
  const result = await openMarketStream(
    respond(
      eventStream([
        "retry: 2000\n\n: keep-alive\n\n",
        `data: ${update.slice(0, 20)}`,
        `${update.slice(20)}\r\n\r\n`,
        `data: {"type":"update",\ndata: "candle":${JSON.stringify(candle)},"ticker":${JSON.stringify(ticker)}}\n\n`,
      ]),
    ),
    TOKEN,
    { instrument: "BTC-PERP", interval: "1m" },
  );
  assert.ok(result.ok);
  const events = await collect(readEventStream(result.data, isMarketEvent));
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], { type: "update", candle, ticker: perpetualTicker });
  assert.deepEqual(events[1], { type: "update", candle, ticker });
});

test("an event that breaks the contract ends the stream", async () => {
  const body = streamOf([`data: ${JSON.stringify({ type: "delta" })}\n\n`]);
  await assert.rejects(collect(readEventStream(body, isAssistantEvent)), ApiUnavailableError);
  const notJson = streamOf(["data: {nope\n\n"]);
  await assert.rejects(collect(readEventStream(notJson, isAssistantEvent)), ApiUnavailableError);
});

test("assistant replies carry the bearer token and refuse non-stream answers", async () => {
  const seen: Request[] = [];
  const request = {
    messages: [{ role: "user" as const, content: "Summarize" }],
    context: { instrument: "ETH-PERP", interval: "1h" as const },
  };
  assert.ok(isAssistantRequest(request));
  assert.ok(!isAssistantRequest({ ...request, messages: [] }));
  // Each kind of account data at most once, as the API requires.
  assert.ok(isAssistantRequest({ ...request, attachments: ["portfolio", "open_orders"] }));
  assert.ok(!isAssistantRequest({ ...request, attachments: ["portfolio", "portfolio"] }));
  const reply = await requestAssistantReply(
    respond(eventStream([`data: {"type":"done"}\n\n`]), seen),
    "t".repeat(43),
    request,
  );
  assert.ok(reply.ok);
  assert.deepEqual(await collect(readEventStream(reply.data, isAssistantEvent)), [
    { type: "done" },
  ]);
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${"t".repeat(43)}`);
  assert.equal(seen[0]?.headers.get("accept"), "text/event-stream");

  const unauthenticated = { error: { code: "unauthenticated", message: "Sign in to continue." } };
  assert.deepEqual(
    await requestAssistantReply(
      respond(jsonResponse(401, unauthenticated)),
      "t".repeat(43),
      request,
    ),
    { ok: false, status: 401, error: unauthenticated.error },
  );
  await assert.rejects(
    requestAssistantReply(respond(jsonResponse(200, {})), "t".repeat(43), request),
    ApiUnavailableError,
  );
});

test("intervals are the contract's", () => {
  assert.ok(isInterval("4h"));
  assert.ok(!isInterval("2h"));
});

test("a caller's signal does not lift the request timeout", async () => {
  const caller = new AbortController();
  const bounded = withTimeout(caller.signal, 10);
  assert(bounded && bounded !== caller.signal);
  // The timeout's own timer does not keep the process running.
  const running = setTimeout(() => {}, 10_000);
  if (!bounded.aborted) await once(bounded, "abort");
  clearTimeout(running);
  assert.equal(bounded.reason.name, "TimeoutError");
  assert.equal(caller.signal.aborted, false);
  assert.equal(withTimeout(caller.signal, null), caller.signal);
  assert.equal(withTimeout(undefined, null), undefined);
});

test("a garbage collection does not lift the request timeout", async () => {
  const callers = Array.from({ length: 50 }, () => new AbortController());
  // Nobody listens, as between a signal's creation and its request.
  const bounded = callers.map((caller) => withTimeout(caller.signal, 50));
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    collectGarbage();
  }
  // Timers fire in the order they are due, so the timeouts have fired by the time this one does.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(bounded.filter((signal) => signal?.aborted).length, callers.length);
});

test("queries leave out parameters that are undefined", () => {
  const params = queryParams({ instrument: "BTC-PERP", limit: 5, before_ms: undefined });
  assert.equal(params.toString(), "instrument=BTC-PERP&limit=5");
});

test("a logo arrives as SVG with its guards, or not at all", async () => {
  const seen: Request[] = [];
  const logo = (type: string) =>
    respond(
      () =>
        new Response("<svg/>", {
          status: 200,
          headers: {
            "content-type": type,
            "content-security-policy": "default-src 'none'; sandbox",
            "x-other": "1",
          },
        }),
      seen,
    );
  const result = await getMarketLogo(logo("image/svg+xml"), TOKEN, "WIF-PERP");
  assert.ok(result.ok);
  assert.equal(seen[0]?.url, "https://api.internal/v1/market/logos/WIF-PERP");
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${TOKEN}`);
  assert.equal(result.data.svg, "<svg/>");
  assert.equal(result.data.headers.get("content-security-policy"), "default-src 'none'; sandbox");
  assert.equal(result.data.headers.get("x-other"), null);
  await assert.rejects(getMarketLogo(logo("text/html"), TOKEN, "WIF-PERP"), ApiUnavailableError);

  const none = await getMarketLogo(
    respond(
      jsonResponse(404, { error: { code: "unknown_logo", message: "That market has no logo." } }),
    ),
    TOKEN,
    "CIGAR-USDC",
  );
  assert.equal(!none.ok && none.error.code, "unknown_logo");
});

test("a market id has a symbol of one to ten characters and a quote of two to ten", () => {
  for (const id of ["S-PERP", "W-PERP", "BTC-PERP", "2Z-PERP", "G-USDC", "ABCDEFGHIJ-PERP"]) {
    assert.ok(isInstrumentId(id), id);
  }
  for (const id of [
    "",
    "S",
    "-PERP",
    "s-PERP",
    "S-P",
    "S-",
    " S-PERP",
    "S-PERP\n",
    "S_-PERP",
    "S-PERP-X",
    "É-PERP",
    "ABCDEFGHIJK-PERP",
  ]) {
    assert.ok(!isInstrumentId(id), JSON.stringify(id));
  }
  const list = (id: string) => ({
    source: "hyperliquid",
    instruments: [
      {
        id,
        base: "S",
        name: "Sonic",
        quote: "USDC",
        kind: "perpetual",
        price_decimals: 5,
        venue: "Hyperliquid",
      },
    ],
    delisted: [],
  });
  assert.ok(isInstrumentList(list("S-PERP")));
  assert.ok(!isInstrumentList(list("-PERP")));
});
