// The drawing tool contract. A tool says how many anchors a person places, how the drawing looks
// and what counts as touching it; the engine places, selects, moves and reshapes every drawing
// the same way. Drawings keep their anchors in time and price, and the engine converts them to
// points on the plot before calling a tool.
import { LINE_WIDTH, labelBox, strokeRound, translucent } from "../frame";
import { segmentDistance } from "../math";
import type { Options, OptionsSchema, OptionValues } from "../options";
import type { Plugin } from "../plugin";
import type { ChartTheme } from "../theme";
import type { Anchor, Point } from "../types";

/** A drawing as its tool sees it: its anchors on the plot and in data terms, and its options. */
export type Shape<Values = Options> = {
  /** The anchors on the plot, in CSS pixels. */
  points: readonly Point[];
  anchors: readonly Anchor[];
  options: Values;
};

/** The plot a drawing sits on, in CSS pixels. */
export type DrawingArea = { width: number; height: number };

/** What a tool needs beyond its shape to paint. */
export type DrawingEnv = DrawingArea & {
  ctx: CanvasRenderingContext2D;
  theme: ChartTheme;
  /** The drawing's color, resolved for the canvas (`chartColor`). */
  color: string;
  format: (price: number) => string;
  /** Selected or under the pointer: drawn a little heavier. */
  emphasis: boolean;
};

/** The toolbox categories Dexera's own tools use; a plugin may name another. */
export const DRAWING_CATEGORIES = {
  lines: "Lines",
  fibonacci: "Fibonacci",
  shapes: "Shapes",
  freehand: "Freehand",
} as const;

type BuiltInCategory = (typeof DRAWING_CATEGORIES)[keyof typeof DRAWING_CATEGORIES];

export type DrawingTool<Schema extends OptionsSchema = OptionsSchema> = Plugin & {
  /**
   * The toolbox button the tool shares with the others of its category, such as "Lines": it
   * shows the one picked last, and the rest open beside it.
   */
  category: BuiltInCategory | (string & {});
  /**
   * The anchors a person places: a fixed count (the first by pressing, the second by dragging or
   * clicking, any more by clicking), or a freehand `path` traced while pressed.
   */
  anchors: number | "path";
  options: Schema;
  /** The tool stays picked after a drawing, for strokes made one after another (the pencil). */
  sticky?: boolean;
  draw: (shape: Shape<OptionValues<Schema>>, env: DrawingEnv) => void;
  /** Whether `point` is on the drawing, within `tolerance` pixels. */
  hit: (
    shape: Shape<OptionValues<Schema>>,
    point: Point,
    tolerance: number,
    area: DrawingArea,
  ) => boolean;
};

/** Types a tool by its options schema and returns it as a plain tool for the registry. */
export function defineDrawingTool<const Schema extends OptionsSchema>(
  tool: DrawingTool<Schema>,
): DrawingTool {
  // Options typed per tool vary with the schema, so TypeScript cannot widen them on its own.
  return tool as unknown as DrawingTool;
}

// Helpers the built-in tools share.

/** Strokes the current path in the drawing's color. */
export function stroke(env: DrawingEnv, width = LINE_WIDTH) {
  strokeRound(env.ctx, env.color, env.emphasis ? width + 0.75 : width);
}

/** A straight line from `a` to `b` in the drawing's color, or another, dashed when asked. */
export function segment(
  env: DrawingEnv,
  a: Point,
  b: Point,
  { width, dash, color }: { width?: number; dash?: readonly number[]; color?: string } = {},
) {
  const { ctx } = env;
  ctx.save();
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  stroke(color ? { ...env, color } : env, width);
  ctx.restore();
}

/** Whether `point` is within `tolerance` of the segment from `a` to `b`. */
export function near(point: Point, a: Point, b: Point, tolerance: number): boolean {
  return segmentDistance(point, a, b) <= tolerance;
}

/** Whether `point` is within `tolerance` of the path through `points` (or of its only point). */
export function nearPath(point: Point, points: readonly Point[], tolerance: number): boolean {
  // The first point pairs with itself, so a single press is still in reach.
  let previous = points[0];
  for (const current of points) {
    if (previous && near(point, previous, current, tolerance)) return true;
    previous = current;
  }
  return false;
}

/** The height on the line through `a` and `b` at `x` (`a`'s when the line is vertical). */
export function yAt(a: Point, b: Point, x: number): number {
  return b.x === a.x ? a.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
}

/** A translucent fill in the drawing's color. */
export function fill(env: DrawingEnv, draw: () => void, opacity = 0.08) {
  translucent(env.ctx, env.color, opacity, draw);
}

/** A price tag's text padding, its height, and its gap from the plot's right edge. */
const TAG_PADDING = 6;
const TAG_HEIGHT = 18;
const TAG_INSET = 4;

/** A price tag at the right edge of the plot, centered on `y`, for lines that span it. */
export function tag(env: DrawingEnv, y: number, text: string) {
  const { ctx, width, theme } = env;
  const boxWidth = ctx.measureText(text).width + TAG_PADDING * 2;
  const left = width - boxWidth - TAG_INSET;
  labelBox(ctx, left, y - TAG_HEIGHT / 2, boxWidth, TAG_HEIGHT, env.color);
  ctx.fillStyle = theme.background;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(text, left + TAG_PADDING, y + 0.5);
}

/** The box two points span. */
export function box(a: Point, b: Point) {
  return {
    left: Math.min(a.x, b.x),
    right: Math.max(a.x, b.x),
    top: Math.min(a.y, b.y),
    bottom: Math.max(a.y, b.y),
  };
}

/**
 * The segment from `a` to `b`, lengthened past either end to the plot's edges when asked: a
 * ray or a full line through two anchors.
 */
export function extend(
  a: Point,
  b: Point,
  left: boolean,
  right: boolean,
  area: DrawingArea,
): [Point, Point] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return [a, b];
  // Far enough to leave the plot from anywhere on it.
  const reach = (area.width + area.height) * 4;
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uy = dy / length;
  // "Left" and "right" are in time: the end with the smaller x is the start.
  const forward = dx >= 0;
  const start = forward ? a : b;
  const end = forward ? b : a;
  const sx = forward ? ux : -ux;
  const sy = forward ? uy : -uy;
  return [
    left ? { x: start.x - sx * reach, y: start.y - sy * reach } : start,
    right ? { x: end.x + sx * reach, y: end.y + sy * reach } : end,
  ];
}
