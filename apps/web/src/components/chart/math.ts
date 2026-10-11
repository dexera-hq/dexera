// Pure arithmetic behind the chart: price ticks, time and index conversion, geometry. No DOM.
import { clamp } from "@/lib/scale";
import type { ChartBar, Point, Values } from "./types";

/** A price range; `min` < `max` once `widen` has run. */
export type Range = { min: number; max: number };

/** Whether a bar closed at or above its open, so it is drawn in the up color. */
export function closedUp({ open, close }: Pick<ChartBar, "open" | "close">): boolean {
  return close >= open;
}

/** Whether a bar has a value: indicators leave NaN where they have none yet. */
export function isValue(value: number | undefined): value is number {
  return value !== undefined && !Number.isNaN(value);
}

/**
 * The lowest and highest of what `visit` includes from items `from` to `to` (within `items`), or
 * null when it includes nothing.
 */
export function rangeOver<Item>(
  items: readonly Item[],
  from: number,
  to: number,
  visit: (item: Item, include: (value: number) => void) => void,
): Range | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  const include = (value: number) => {
    if (value < min) min = value;
    if (value > max) max = value;
  };
  for (let index = Math.max(0, from); index <= to && index < items.length; index += 1) {
    const item = items[index];
    if (item !== undefined) visit(item, include);
  }
  return min <= max ? { min, max } : null;
}

/** The lowest and highest of `values` from index `from` to `to`, or null when none has a value. */
export function extent(values: Values, from: number, to: number): Range | null {
  return rangeOver(values, from, to, (value, include) => {
    if (isValue(value)) include(value);
  });
}

/** The range covering both, or the one that is set. */
export function union(a: Range | null, b: Range | null): Range | null {
  if (!a) return b;
  if (!b) return a;
  return { min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) };
}

/**
 * The range with `top` and `bottom` fractions of its height added as margins. A flat range
 * (every price equal) opens around its value so its line sits mid-pane.
 */
export function widen({ min, max }: Range, top: number, bottom: number): Range {
  if (max - min <= Math.abs(max) * 1e-9) {
    const half = Math.max(Math.abs(max) * 0.01, 1e-6);
    return { min: min - half, max: max + half };
  }
  const span = max - min;
  const inner = 1 - top - bottom;
  const full = span / Math.max(inner, 0.1);
  return { min: min - full * bottom, max: max + full * top };
}

/**
 * The tick step for `span` spread over `pixels`, at least `minGap` pixels apart: 1, 2, 2.5 or 5
 * times a power of ten, never finer than the price precision allows.
 */
export function priceStep(span: number, pixels: number, minGap: number, precision: number): number {
  const count = Math.max(1, pixels / minGap);
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((value) => value >= raw);
  return Math.max(step ?? 10 * power, 10 ** -precision);
}

/** Tick values in the range, multiples of `step`. */
export function priceTicks({ min, max }: Range, step: number): number[] {
  const ticks: number[] = [];
  const first = Math.ceil(min / step);
  const last = Math.floor(max / step);
  // A bounded loop: a range that is too fine for its step yields nothing rather than hanging.
  for (let index = first; index <= last && ticks.length < 200; index += 1) {
    ticks.push(index * step);
  }
  return ticks;
}

/** The seconds between candles when there are too few to tell: a minute. */
export const DEFAULT_INTERVAL = 60;

/** The seconds between candles: the smallest gap among the last few, or `DEFAULT_INTERVAL`. */
export function barInterval(bars: readonly ChartBar[]): number {
  let interval = Number.POSITIVE_INFINITY;
  for (let index = Math.max(1, bars.length - 8); index < bars.length; index += 1) {
    const gap = (bars[index]?.time ?? 0) - (bars[index - 1]?.time ?? 0);
    if (gap > 0) interval = Math.min(interval, gap);
  }
  return Number.isFinite(interval) ? interval : DEFAULT_INTERVAL;
}

/**
 * Where bars sit on a plot `width` pixels wide, with bars `spacing` pixels apart and the plot's
 * right edge at fractional bar index `right`: the x of a bar's center.
 */
export function xOfIndex(index: number, right: number, width: number, spacing: number): number {
  return width + (index - right) * spacing - spacing / 2;
}

/** The fractional bar index at `x`: `xOfIndex` turned around. */
export function indexOfX(x: number, right: number, width: number, spacing: number): number {
  return right + (x - width + spacing / 2) / spacing;
}

/** The `right` that puts bar `index` at `x`: `xOfIndex` solved for the right edge. */
export function rightFor(index: number, x: number, width: number, spacing: number): number {
  return index - (x - width + spacing / 2) / spacing;
}

/**
 * A live bar into `bars`, in place: it replaces the newest when their times match, or is
 * appended when newer. An older bar is ignored. Says which happened.
 */
export function upsertBar(bars: ChartBar[], bar: ChartBar): "replaced" | "appended" | null {
  const last = bars.at(-1);
  if (last && bar.time < last.time) return null;
  if (last && bar.time === last.time) {
    bars[bars.length - 1] = bar;
    return "replaced";
  }
  bars.push(bar);
  return "appended";
}

/** The index of the last bar at or before `time`, or -1 when every bar is later. */
function barAtOrBefore(bars: readonly ChartBar[], time: number): number {
  let low = 0;
  let high = bars.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((bars[middle]?.time ?? 0) <= time) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/**
 * The fractional bar index of `time`: between two bars it interpolates, beyond either end it
 * extrapolates by the bar interval. Drawings keep times, and the chart places them with this.
 */
export function indexOfTime(bars: readonly ChartBar[], time: number, interval: number): number {
  const first = bars[0];
  const last = bars.at(-1);
  if (!first || !last) return 0;
  if (time <= first.time) return (time - first.time) / interval;
  if (time >= last.time) return bars.length - 1 + (time - last.time) / interval;
  const index = barAtOrBefore(bars, time);
  const left = bars[index] ?? first;
  const right = bars[index + 1] ?? last;
  const gap = right.time - left.time;
  return index + (gap > 0 ? (time - left.time) / gap : 0);
}

/** The time at a fractional bar index; the inverse of `indexOfTime`. */
export function timeOfIndex(bars: readonly ChartBar[], index: number, interval: number): number {
  const first = bars[0];
  const last = bars.at(-1);
  if (!first || !last) return index * interval;
  if (index <= 0) return first.time + index * interval;
  if (index >= bars.length - 1) return last.time + (index - (bars.length - 1)) * interval;
  const whole = Math.floor(index);
  const left = bars[whole] ?? first;
  const right = bars[whole + 1] ?? last;
  return left.time + (right.time - left.time) * (index - whole);
}

/** The distance between two points. */
export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** The distance from `point` to the segment from `a` to `b`. */
export function segmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / length, 0, 1);
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

/**
 * The path with points closer than `tolerance` to the line between their neighbours removed
 * (Ramer–Douglas–Peucker), so a freehand stroke keeps its shape with far fewer points. Past
 * `max` points the tolerance doubles until no more remain: a long, winding stroke keeps its whole
 * length, drawn more coarsely, rather than losing its end.
 */
export function simplify<T extends Point>(
  points: readonly T[],
  tolerance: number,
  max = Number.POSITIVE_INFINITY,
): T[] {
  let kept = ramerDouglasPeucker(points, tolerance);
  // Two points (the ends) always fit, which a large enough tolerance comes down to.
  const limit = Math.max(max, 2);
  for (let coarser = Math.max(tolerance * 2, 1); kept.length > limit; coarser *= 2) {
    kept = ramerDouglasPeucker(points, coarser);
  }
  return kept;
}

function ramerDouglasPeucker<T extends Point>(points: readonly T[], tolerance: number): T[] {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  for (let span = stack.pop(); span; span = stack.pop()) {
    const [start, end] = span;
    const a = points[start];
    const b = points[end];
    if (!a || !b) continue;
    let farthest = -1;
    let farthestDistance = tolerance;
    for (let index = start + 1; index < end; index += 1) {
      const point = points[index];
      const d = point ? segmentDistance(point, a, b) : 0;
      if (d > farthestDistance) {
        farthestDistance = d;
        farthest = index;
      }
    }
    if (farthest >= 0) {
      keep[farthest] = 1;
      stack.push([start, farthest], [farthest, end]);
    }
  }
  return points.filter((_, index) => keep[index] === 1);
}

/** A frame's length in milliseconds at 60 frames a second, the step easing rates are given for. */
export const FRAME_MS = 16;

/** Moves `current` toward `target`, closing `rate` of the gap per frame, scaled by `dt`. */
export function approach(current: number, target: number, dt: number, rate = 0.22): number {
  const k = 1 - (1 - rate) ** (dt / FRAME_MS);
  const next = current + (target - current) * k;
  return Math.abs(target - next) <= Math.abs(target) * 1e-7 ? target : next;
}

/** Ease out cubic, for tweens between 0 and 1. */
export function easeOut(t: number): number {
  return 1 - (1 - clamp(t, 0, 1)) ** 3;
}
