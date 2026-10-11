// The series view contract: how the price itself is drawn, such as candles or a line.
import type { Frame } from "../frame";
import { type Range, rangeOver, union } from "../math";
import type { Plugin } from "../plugin";
import type { ChartBar } from "../types";

export type SeriesDefinition = Plugin & {
  /** The prices the view shows for bars `from` to `to`, for the price scale. */
  range: (bars: readonly ChartBar[], from: number, to: number, lastClose: number) => Range | null;
  draw: (frame: Frame) => void;
  /** Whether a live tick ripples out from the newest point, for views that end in a point. */
  ripple?: boolean;
};

/** The bar as drawn: the newest one closes at the eased price. */
export function closeOf(frame: Frame, index: number, bar: ChartBar): number {
  return index === frame.bars.length - 1 ? frame.lastClose : bar.close;
}

/** The lowest and highest of `pick` over bars `from` to `to`, and the eased close when in view. */
export function rangeOf(
  bars: readonly ChartBar[],
  from: number,
  to: number,
  lastClose: number,
  pick: (bar: ChartBar) => [number, number],
): Range | null {
  const range = rangeOver(bars, from, to, (bar, include) => {
    for (const value of pick(bar)) include(value);
  });
  // The newest bar is drawn at the eased close, which the range must hold too.
  const live = to >= bars.length - 1 && bars.length > 0;
  return live ? union(range, { min: lastClose, max: lastClose }) : range;
}
