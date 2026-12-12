import assert from "node:assert/strict";
import test from "node:test";
import type { Candle } from "@dexera/api-client";
import { barOpen, replayBars } from "../src/features/replay/bars";
import { MINUTE_MS } from "../src/lib/time";

const start = Date.UTC(2026, 11, 10, 23, 59);
const midnight = start + MINUTE_MS;
const candle = (time_ms: number, close: number): Candle => ({
  time_ms,
  open: 5,
  low: Math.min(close, 4),
  high: Math.max(close, 6),
  close,
  volume: 3,
});

test("partial UTC candles only accumulate revealed minutes, once, across every scale", () => {
  const minutes = [
    candle(start - MINUTE_MS, 7),
    candle(start, 1),
    candle(midnight, 9),
    candle(midnight + MINUTE_MS, 999),
  ];
  for (const interval of ["15m", "1h", "4h", "1d"] as const) {
    const time = barOpen(start, interval);
    const prefix = Object.freeze([Object.freeze(candle(time * 1000, 7))]);
    const through = (at: number) => replayBars(minutes, start, at, interval, prefix);
    assert.deepEqual(through(start + 2000), [
      { time, open: 5, low: 4, high: 7, close: 7, volume: 3 },
    ]);
    const first = { time, open: 5, low: 1, high: 7, close: 1, volume: 6 };
    assert.deepEqual(through(midnight), [first]);
    assert.deepEqual(through(midnight + MINUTE_MS), [
      first,
      { time: midnight / 1000, open: 5, low: 4, high: 9, close: 9, volume: 3 },
    ]);
    assert.deepEqual(through(midnight), [first]);
  }
  assert.deepEqual(
    replayBars(minutes, start, midnight, "1m", []).map((c) => c.close),
    [7, 1],
  );
});

test("an exact UTC boundary creates no candle until the first minute closes", () => {
  const context = [candle(midnight - 60 * MINUTE_MS, 7)];
  const minutes = [candle(midnight, 9)];
  assert.equal(replayBars(minutes, midnight, midnight, "1h", context).length, 1);
  assert.equal(replayBars(minutes, midnight, midnight + MINUTE_MS, "1h", context).length, 2);
});
