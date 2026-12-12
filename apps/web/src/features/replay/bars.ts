import type { Candle } from "@dexera/api-client";
import type { ChartBar } from "@/components/chart/types";
import type { TerminalInterval } from "@/lib/chart-interval";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/lib/time";

export const intervalMs = {
  "1m": MINUTE_MS,
  "15m": 15 * MINUTE_MS,
  "1h": HOUR_MS,
  "4h": 4 * HOUR_MS,
  "1d": DAY_MS,
} satisfies Record<TerminalInterval, number>;

export function barOpen(at: number, interval: TerminalInterval) {
  const width = intervalMs[interval];
  return (Math.floor(at / width) * width) / 1000;
}

function toBar({ time_ms, open, high, low, close, volume }: Candle): ChartBar {
  return { time: time_ms / 1000, open, high, low, close, volume };
}

// Rebuild from the immutable start on each frame. A retry cannot count volume twice,
// and switching scales never changes the minute series used by the execution engine.
export function replayBars(
  minutes: readonly Candle[],
  start: number,
  cursor: number,
  interval: TerminalInterval,
  context: readonly Candle[],
): ChartBar[] {
  const visible = minutes.filter((c) => c.time_ms + MINUTE_MS <= cursor);
  if (interval === "1m") return visible.map(toBar);
  const bars = context.filter((c) => c.time_ms < start).map(toBar);
  for (const minute of visible) {
    if (minute.time_ms < start) continue;
    const time = barOpen(minute.time_ms, interval);
    const last = bars.at(-1);
    if (!last || last.time !== time) {
      bars.push({ ...toBar(minute), time });
    } else {
      last.high = Math.max(last.high, minute.high);
      last.low = Math.min(last.low, minute.low);
      last.close = minute.close;
      last.volume += minute.volume;
    }
  }
  return bars;
}
