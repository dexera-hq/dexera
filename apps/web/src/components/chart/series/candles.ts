import { ChartCandlestickIcon } from "@hugeicons/core-free-icons";
import { columnWidth, type Frame, fillDevicePaths } from "../frame";
import { closedUp } from "../math";
import { closeOf, rangeOf, type SeriesDefinition } from "./series";

/**
 * Candles in device pixels, so bodies and wicks land on whole pixels at any zoom. Up and down
 * candles each go into one path and one fill: two fills per frame however many are visible.
 */
function drawCandles(frame: Frame) {
  const { ctx, dpr, bars, from, to, barSpacing, x, y, theme } = frame;
  if (to < from) return;
  const wick = Math.max(1, Math.floor(dpr));
  let body = columnWidth(frame);
  // Bodies and wicks share a center only when their widths are both odd or both even.
  if ((body - wick) % 2 !== 0) body = Math.max(wick, body - 1);
  const bodies = barSpacing * dpr >= 3;
  const up = new Path2D();
  const down = new Path2D();
  for (let index = from; index <= to; index += 1) {
    const bar = bars[index];
    if (!bar) continue;
    const mark = closeOf(frame, index, bar);
    let close = mark;
    let high = Math.max(bar.high, mark);
    let low = Math.min(bar.low, mark);
    const reveal = frame.candleReveal;
    if (index === bars.length - 1 && reveal !== undefined && reveal < 1) {
      // Grow all three lengths together from the open of an already closed candle.
      close = bar.open + (mark - bar.open) * reveal;
      high = bar.open + (high - bar.open) * reveal;
      low = bar.open + (low - bar.open) * reveal;
    }
    const path = closedUp({ open: bar.open, close: mark }) ? up : down;
    const center = Math.round(x(index) * dpr);
    const top = Math.round(y(high) * dpr);
    const bottom = Math.round(y(low) * dpr);
    path.rect(center - (wick >> 1), top, wick, Math.max(1, bottom - top));
    if (bodies) {
      const open = Math.round(y(bar.open) * dpr);
      const shut = Math.round(y(close) * dpr);
      const bodyTop = Math.min(open, shut);
      path.rect(center - (body >> 1), bodyTop, body, Math.max(wick, Math.abs(open - shut)));
    }
  }
  fillDevicePaths(ctx, [
    { path: up, color: theme.up },
    { path: down, color: theme.down },
  ]);
}

export const candles: SeriesDefinition = {
  type: "candles",
  name: "Candles",
  icon: ChartCandlestickIcon,
  range: (bars, from, to, last) => rangeOf(bars, from, to, last, (bar) => [bar.low, bar.high]),
  draw: drawCandles,
};
