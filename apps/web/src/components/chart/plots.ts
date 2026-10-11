// What an indicator draws, as data: lines, histograms, bands, levels and zones over its values.
// The chart renders, scales and labels plots, so most indicators are only their arithmetic, and
// values computed elsewhere (a worker, a strategy, the API) draw the same way.
import {
  columnWidth,
  type Frame,
  fillDevicePaths,
  GUIDE_DASH,
  LINE_WIDTH,
  rule,
  strokeValues,
  translucent,
} from "./frame";
import { extent, isValue, type Range, union } from "./math";
import { type ChartColor, chartColor } from "./palette";
import type { ChartTheme } from "./theme";
import type { Values } from "./types";

/**
 * A plot's color in theme terms. `accent` is the indicator's own color, `accent+1` and
 * `accent+2` the line colors after it (for a second and third line); the rest name tokens.
 */
export type PlotColor = "accent" | "accent+1" | "accent+2" | "ink" | "muted" | "up" | "down";

type Format = (value: number) => string;

export type Plot =
  | {
      kind: "line";
      /** In the legend; a plot with no label is left out of it. */
      label?: string;
      values: Values;
      color: PlotColor;
      width?: number;
      /** The legend's format, when it differs from the scale's. */
      format?: Format;
    }
  | {
      kind: "histogram";
      label?: string;
      values: Values;
      /** One color, or one per bar, such as up and down volume. */
      color: PlotColor | ((index: number) => PlotColor);
      opacity?: number;
      /** Where the columns start; the scale always includes it. */
      base?: number;
      format?: Format;
    }
  /** The area between two lines, such as Bollinger Bands. */
  | {
      kind: "band";
      upper: Values;
      lower: Values;
      color: PlotColor;
      opacity?: number;
    }
  /** A horizontal guide at a fixed value, such as RSI's 70. */
  | { kind: "level"; value: number; color?: PlotColor }
  /** The area between two fixed values, such as RSI's 30 to 70. */
  | {
      kind: "zone";
      from: number;
      to: number;
      color?: PlotColor;
      opacity?: number;
    };

/** One value in the legend, such as "Upper: 64,210.5". */
export type LegendValue = { label: string; value: string; color: string };

/**
 * How one indicator instance paints: its plot colors resolved against its own color, and the
 * format of the scale it sits on (the price's for overlays, its own otherwise).
 */
export type Paint = { color: (color: PlotColor) => string; format: Format };

export function paintOf(theme: ChartTheme, accent: ChartColor, format: Format): Paint {
  return { color: (color) => resolveColor(theme, color, accent), format };
}

function resolveColor(theme: ChartTheme, color: PlotColor, accent: ChartColor): string {
  switch (color) {
    case "accent":
      return chartColor(theme, accent);
    case "accent+1":
      return chartColor(theme, accent, 1);
    case "accent+2":
      return chartColor(theme, accent, 2);
    case "ink":
      return theme.foreground;
    case "muted":
      return theme.border;
    case "up":
      return theme.up;
    case "down":
      return theme.down;
  }
}

const colorAt = (color: PlotColor | ((index: number) => PlotColor), index: number) =>
  typeof color === "function" ? color(index) : color;

/** Paints `plots` in order: fills first as written, so a band sits under its lines. */
export function drawPlots(frame: Frame, plots: readonly Plot[], paint: Paint) {
  const { ctx, width, y } = frame;
  for (const plot of plots) {
    switch (plot.kind) {
      case "line":
        drawLine(frame, plot.values, paint.color(plot.color), plot.width);
        break;
      case "histogram":
        drawHistogram(frame, plot, paint);
        break;
      case "band":
        drawBand(frame, plot.upper, plot.lower, paint.color(plot.color), plot.opacity ?? 0.08);
        break;
      case "level":
        rule(frame, y(plot.value), paint.color(plot.color ?? "muted"), {
          dash: GUIDE_DASH,
          width: 1,
        });
        break;
      case "zone": {
        const top = y(Math.max(plot.from, plot.to));
        const bottom = y(Math.min(plot.from, plot.to));
        translucent(ctx, paint.color(plot.color ?? "ink"), plot.opacity ?? 0.035, () =>
          ctx.fillRect(0, top, width, bottom - top),
        );
        break;
      }
    }
  }
}

/** Strokes `values` as a line across the frame's visible bars, broken where there is none. */
function drawLine(frame: Frame, values: Values, color: string, width = LINE_WIDTH) {
  strokeValues(frame, (index) => values[index], color, width);
}

/**
 * Columns in device pixels, one path per color: a frame costs one fill per color however many
 * columns show.
 */
function drawHistogram(frame: Frame, plot: Extract<Plot, { kind: "histogram" }>, paint: Paint) {
  const { ctx, dpr, from, to, x, y } = frame;
  if (to < from) return;
  const width = columnWidth(frame);
  const base = Math.round(y(plot.base ?? 0) * dpr);
  const paths = new Map<PlotColor, Path2D>();
  for (let index = from; index <= to; index += 1) {
    const value = plot.values[index];
    if (!isValue(value)) continue;
    const key = colorAt(plot.color, index);
    let path = paths.get(key);
    if (!path) {
      path = new Path2D();
      paths.set(key, path);
    }
    const top = Math.round(y(value) * dpr);
    const left = Math.round(x(index) * dpr) - (width >> 1);
    path.rect(left, Math.min(top, base), width, Math.max(1, Math.abs(base - top)));
  }
  const alpha = plot.opacity ?? 1;
  fillDevicePaths(
    ctx,
    [...paths].map(([key, path]) => ({ path, color: paint.color(key), alpha })),
  );
}

function drawBand(frame: Frame, upper: Values, lower: Values, color: string, opacity: number) {
  const { ctx, from, to, x, y } = frame;
  const start = Math.max(0, from - 1);
  const end = Math.min(upper.length - 1, lower.length - 1, to + 1);
  const both = (index: number) => isValue(upper[index]) && isValue(lower[index]);
  // Each run of bars where both lines have values is filled on its own.
  let index = start;
  translucent(ctx, color, opacity, () => {
    while (index <= end) {
      while (index <= end && !both(index)) index += 1;
      const runStart = index;
      while (index <= end && both(index)) index += 1;
      const runEnd = index - 1;
      if (runEnd < runStart) continue;
      ctx.beginPath();
      // Every bar of the run has both values, as `both` found.
      for (let at = runStart; at <= runEnd; at += 1) ctx.lineTo(x(at), y(upper[at] ?? 0));
      for (let at = runEnd; at >= runStart; at -= 1) ctx.lineTo(x(at), y(lower[at] ?? 0));
      ctx.closePath();
      ctx.fill();
    }
  });
}

/** The values `plots` show for bars `from` to `to`, for the scale they sit on. */
export function plotsRange(plots: readonly Plot[], from: number, to: number): Range | null {
  let range: Range | null = null;
  for (const plot of plots) {
    switch (plot.kind) {
      case "line":
        range = union(range, extent(plot.values, from, to));
        break;
      case "band":
        range = union(range, union(extent(plot.upper, from, to), extent(plot.lower, from, to)));
        break;
      case "histogram": {
        // Columns grow from their base, so the scale shows it with them.
        const columns = extent(plot.values, from, to);
        const base = plot.base ?? 0;
        range = union(range, columns && union(columns, { min: base, max: base }));
        break;
      }
      // Levels and zones are guides: they show when the values reach them.
      case "level":
      case "zone":
        break;
    }
  }
  return range;
}

/** The labelled lines' and histograms' values at bar `index`. */
export function plotsLegend(plots: readonly Plot[], index: number, paint: Paint): LegendValue[] {
  const values: LegendValue[] = [];
  for (const plot of plots) {
    if ((plot.kind !== "line" && plot.kind !== "histogram") || !plot.label) continue;
    const value = plot.values[index];
    if (!isValue(value)) continue;
    values.push({
      label: plot.label,
      value: (plot.format ?? paint.format)(value),
      color: paint.color(colorAt(plot.color, index)),
    });
  }
  return values;
}
