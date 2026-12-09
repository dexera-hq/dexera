import assert from "node:assert/strict";
import test from "node:test";
import type { AssistantEvent, Candle, Ticker } from "@dexera/api-client";
import type { ChartBar } from "../src/components/chart/types";
import { carriedLogo, monogram } from "../src/components/market-logo/market-logos";
import { clip, sourceHref } from "../src/features/terminal/format";
import {
  applyEvent,
  isThinking,
  type Reply,
  replyLimit,
  replyPhase,
} from "../src/features/terminal/reply";
import { continuesFrom, overlay } from "../src/features/terminal/use-market";
import { isShortcut, SEARCH_KEY } from "../src/lib/shortcut";
import { ValueStore } from "../src/lib/value-store";

const bar = (minute: number, close = 1): ChartBar => ({
  time: minute * 60,
  open: 1,
  high: 1,
  low: 1,
  close,
  volume: 1,
});
const candle = (minute: number): Candle => ({
  time_ms: minute * 60_000,
  open: 1,
  high: 1,
  low: 1,
  close: 1,
  volume: 1,
});
const ticker: Ticker = {
  last: 1,
  open_24h: 1,
  high_24h: 1,
  low_24h: 1,
  volume_24h: 1,
  time_ms: 0,
};
const update = (minute: number, closed?: number) => ({
  type: "update" as const,
  candle: candle(minute),
  closed: closed === undefined ? null : candle(closed),
  ticker,
});

test("text is cut by code point, never through a surrogate pair", () => {
  const text = `${"a".repeat(1999)}😀b`;
  assert.equal(clip(text, 2000), `${"a".repeat(1999)}😀`);
  assert.equal(clip("😀😀", 1), "😀");
  assert.equal(clip("short", 2000), "short");
  // A lone surrogate would make the API reject the whole request.
  assert.equal(clip("a\ud83db", 10), "a�b");
});

test("only https citation links are opened", () => {
  assert.equal(sourceHref("https://example.com/a"), "https://example.com/a");
  for (const url of ["http://example.com", "javascript:alert(1)", "data:text/html,x", "nope", ""]) {
    assert.equal(sourceHref(url), null, url);
  }
  assert.equal(sourceHref(undefined), null);
});

test("a stream continues stored bars only when no candle closed unseen", () => {
  const last = bar(10);
  assert.equal(continuesFrom(last, update(10)), true);
  assert.equal(continuesFrom(last, update(11, 10)), true);
  // Minute 10 closed before the stream's first event: its stored values are partial.
  assert.equal(continuesFrom(last, update(11)), false);
  assert.equal(continuesFrom(last, update(15, 14)), false);
  assert.equal(continuesFrom(undefined, update(10)), false);
});

test("caught-up candles replace stored ones, and a gap asks for a reload", () => {
  const stored = [bar(1), bar(2), bar(3, 5)];
  assert.deepEqual(overlay(stored, [bar(3, 7), bar(4)]), [bar(1), bar(2), bar(3, 7), bar(4)]);
  assert.deepEqual(overlay(stored, []), stored);
  // Minute 4 to 9 would be missing.
  assert.equal(overlay(stored, [bar(10), bar(11)]), null);
  assert.equal(overlay([], [bar(1)]), null);
});

test("a value store notifies subscribers of new values only, as the ticker feed uses it", () => {
  const feed = new ValueStore<Ticker>();
  let calls = 0;
  const unsubscribe = feed.subscribe(() => calls++);
  feed.set(ticker);
  feed.set(ticker);
  assert.equal(feed.get(), ticker);
  assert.equal(calls, 1);
  unsubscribe();
  feed.set(null);
  assert.equal(calls, 1);
});

test("a reply is built from its events in order", () => {
  const start: Reply = {
    id: "turn-1",
    role: "assistant",
    reasoning: "",
    tools: [],
    text: "",
    citations: [],
    status: "streaming",
    createdAt: 0,
  };
  const citation = {
    id: 1,
    kind: "market_data",
    title: "BTC-PERP 1h candles",
    source: "Simulated market data",
    observed_at_ms: 0,
  } as const;
  const events: AssistantEvent[] = [
    { type: "reasoning", text: "Reading " },
    { type: "reasoning", text: "candles." },
    { type: "tool_started", tool: { id: 1, name: "market_candles", label: "Reading candles" } },
    { type: "tool_finished", id: 1, status: "completed", summary: "48 candles" },
    { type: "citation", citation },
    { type: "delta", text: "Up 1% " },
    { type: "delta", text: "[1]." },
    { type: "done" },
  ];
  const states = events.reduce<Reply[]>(
    (all, event) => [...all, applyEvent(all.at(-1) ?? start, event)],
    [],
  );
  assert.equal(isThinking(states[3] ?? start), true);
  assert.deepEqual(states.at(-1), {
    ...start,
    reasoning: "Reading candles.",
    tools: [
      {
        id: 1,
        name: "market_candles",
        label: "Reading candles",
        status: "completed",
        summary: "48 candles",
      },
    ],
    citations: [citation],
    text: "Up 1% [1].",
    status: "done",
  });
  const failed = applyEvent(start, {
    type: "error",
    error: { code: "unavailable", message: "Down" },
  });
  assert.deepEqual([failed.status, failed.failure?.message], ["error", "Down"]);
  // A declined trade signal still answers, and the reply remembers why it declined.
  const declined = [
    { type: "declined", reason: "trade_signal" },
    { type: "delta", text: "I can't tell you." },
    { type: "done" },
  ] satisfies AssistantEvent[];
  const answered = declined.reduce<Reply>((reply, event) => applyEvent(reply, event), start);
  assert.deepEqual([answered.declined, answered.status], ["trade_signal", "done"]);
});

test("a reply's phase follows its stream, then the words still appearing, then how it ended", () => {
  const start: Reply = {
    id: "r",
    role: "assistant",
    reasoning: "",
    tools: [],
    text: "",
    citations: [],
    status: "streaming",
    createdAt: 0,
  };
  const tool = { id: 1, name: "market_candles", label: "Reading candles" } as const;
  const reading: Reply = { ...start, tools: [{ ...tool, status: "running" }] };
  const read: Reply = { ...start, tools: [{ ...tool, status: "completed" }] };
  const phases = [
    replyPhase(start, true),
    replyPhase(reading, true),
    replyPhase(read, true),
    replyPhase({ ...read, text: "Up" }, true),
    // The stream ended, but the last words are still appearing.
    replyPhase({ ...read, text: "Up", status: "done" }, false),
    replyPhase({ ...read, text: "Up", status: "done" }, true),
    replyPhase({ ...read, text: "Up", status: "done", declined: "trade_signal" }, true),
    replyPhase({ ...read, text: "Up", status: "stopped" }, true),
  ];
  assert.deepEqual(phases, [
    "thinking",
    "researching",
    "thinking",
    "writing",
    "writing",
    "done",
    "declined",
    "stopped",
  ]);
  const down: Reply = { ...start, status: "error", failure: { message: "Down" } };
  const limited: Reply = { ...start, status: "error", failure: { message: "Wait", until: 9 } };
  assert.deepEqual(
    [replyPhase(down, true), replyLimit(down), replyPhase(limited, true), replyLimit(limited)],
    ["error", null, "refused", { message: "Wait", until: 9 }],
  );
});

test("a market's logo is its own, whatever its ticker", () => {
  assert.equal(carriedLogo("BTC-PERP"), "/assets/markets/btc.svg");
  // Perpetuals on a thousand tokens and wrapped spot tokens take the underlying's.
  assert.equal(carriedLogo("KPEPE-PERP"), "/assets/markets/pepe.svg");
  assert.equal(carriedLogo("UBTC-USDC"), "/assets/markets/btc.svg");
  // The spot tokens under these tickers are other assets.
  for (const id of ["MON", "BERA", "TRUMP", "PUMP", "BTC"]) {
    assert.equal(carriedLogo(`${id}-USDC`), null);
  }
  assert.equal(carriedLogo("NOPE-PERP"), null);
  assert.equal(carriedLogo("constructor"), null);
  assert.equal(monogram("KBONK-PERP"), "KB");
  // A one letter symbol is its own letter, and only confirmed ones are carried.
  assert.equal(carriedLogo("S-PERP"), "/assets/markets/sonic.svg");
  assert.equal(carriedLogo("W-PERP"), null);
  assert.equal(monogram("W-PERP"), "W");
});

test("a shortcut is its key with Cmd or Ctrl, in either case, and nothing else", () => {
  const press = (key: string, modifiers: Partial<KeyboardEvent> = {}) =>
    ({ key, metaKey: false, ctrlKey: false, ...modifiers }) as KeyboardEvent;
  assert.equal(isShortcut(press("k", { metaKey: true }), SEARCH_KEY), true);
  assert.equal(isShortcut(press("K", { ctrlKey: true }), SEARCH_KEY), true);
  assert.equal(isShortcut(press("k"), SEARCH_KEY), false);
  assert.equal(isShortcut(press("j", { metaKey: true }), SEARCH_KEY), false);
});
