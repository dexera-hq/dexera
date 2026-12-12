import { isValue } from "./math";
import type { ChartTheme } from "./theme";
import type { ChartBar } from "./types";

/**
 * What a renderer needs to paint one pane: the context (scaled to CSS pixels), the visible bars
 * and the pane's coordinates. Series views and indicators paint through a frame (drawings through
 * a `DrawingEnv`, which works in plot points), so a new one needs no change to the engine.
 */
export type Frame = {
  ctx: CanvasRenderingContext2D;
  /** Device pixels per CSS pixel; renderers that need crisp edges round to `1 / dpr`. */
  dpr: number;
  theme: ChartTheme;
  bars: readonly ChartBar[];
  /** Visible bar indices, inclusive and within `bars`; `to` < `from` when none are visible. */
  from: number;
  to: number;
  /** CSS pixels per bar. */
  barSpacing: number;
  /** The center of bar `index` (fractional indices too). */
  x: (index: number) => number;
  /** The pane's box within the plot. */
  top: number;
  height: number;
  width: number;
  y: (value: number) => number;
  /** The newest close as drawn: it eases toward the live price. */
  lastClose: number;
  /** Presentation progress of the latest closed replay candle. */
  candleReveal?: number;
};

/** How wide lines, handles and outlines are stroked unless a plugin asks otherwise. */
export const LINE_WIDTH = 1.5;

/** The dash of a guide line, such as a level or a channel's middle. */
export const GUIDE_DASH: readonly number[] = [4, 4];

/** The share of a bar's slot a candle body or a histogram column fills. */
const COLUMN_SHARE = 0.72;

/** A candle body's or a column's width in device pixels, at least one. */
export function columnWidth({ barSpacing, dpr }: Pick<Frame, "barSpacing" | "dpr">): number {
  return Math.max(1, Math.floor(barSpacing * COLUMN_SHARE * dpr));
}

/** Where a one device pixel line at `value` (CSS pixels) is drawn so it stays sharp. */
export const hairline = (value: number, dpr: number) => Math.round(value * dpr) / dpr + 0.5 / dpr;

/**
 * A line across the pane at `y`, on whole device pixels so it stays sharp: one device pixel wide
 * unless `width` (CSS pixels) is given, and dashed when `dash` is.
 */
export function rule(
  { ctx, dpr, width: paneWidth }: Pick<Frame, "ctx" | "dpr" | "width">,
  y: number,
  color: string,
  { dash = [], width }: { dash?: readonly number[]; width?: number } = {},
) {
  const pixels = Math.max(1, Math.round((width ?? 1 / dpr) * dpr));
  // An odd number of device pixels is centered on one, an even number between two.
  const at = Math.round(y * dpr) / dpr + (pixels % 2 === 1 ? 0.5 / dpr : 0);
  ctx.save();
  ctx.setLineDash(dash);
  ctx.strokeStyle = color;
  ctx.lineWidth = pixels / dpr;
  ctx.beginPath();
  ctx.moveTo(0, at);
  ctx.lineTo(paneWidth, at);
  ctx.stroke();
  ctx.restore();
}

/** Strokes the current path with round joins and caps, as every line on the chart is drawn. */
export function strokeRound(ctx: CanvasRenderingContext2D, color: string, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
}

/**
 * A line through `valueAt` each visible bar, and one bar either side so it runs to the pane's
 * edges, broken where there is no value.
 */
export function strokeValues(
  frame: Frame,
  valueAt: (index: number) => number | undefined,
  color: string,
  width: number,
) {
  const { ctx, bars, from, to, x, y } = frame;
  if (to < from) return;
  ctx.beginPath();
  let drawing = false;
  for (let index = Math.max(0, from - 1); index <= Math.min(to + 1, bars.length - 1); index += 1) {
    const value = valueAt(index);
    if (!isValue(value)) {
      drawing = false;
      continue;
    }
    if (drawing) ctx.lineTo(x(index), y(value));
    else ctx.moveTo(x(index), y(value));
    drawing = true;
  }
  strokeRound(ctx, color, width);
}

/**
 * Fills `paths` built in device pixels (so their edges land on whole pixels), each in its color
 * and opacity: one fill per path however many shapes it holds.
 */
export function fillDevicePaths(
  ctx: CanvasRenderingContext2D,
  paths: readonly { path: Path2D; color: string; alpha?: number }[],
) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const { path, color, alpha = 1 } of paths) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fill(path);
  }
  ctx.restore();
}

/** Runs `fill` with `color` as a translucent fill at `opacity`, leaving the context as it was. */
export function translucent(
  ctx: CanvasRenderingContext2D,
  color: string,
  opacity: number,
  fill: () => void,
) {
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.fillStyle = color;
  fill();
  ctx.restore();
}

/** The rounded box behind a label on an axis or at the plot's edge. */
export function labelBox(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  width: number,
  height: number,
  color: string,
) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, 4);
  ctx.fill();
}
