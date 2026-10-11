import { TextAlignJustifyCenterIcon } from "@hugeicons/core-free-icons";
import { GUIDE_DASH } from "../frame";
import { DRAWING_CATEGORIES, defineDrawingTool, fill, near, segment } from "./drawing-tool";

/** Fibonacci retracement ratios, from the end anchor (0) back to the start anchor (1). */
export const FIBONACCI_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

/**
 * Each level's value between the start anchor's and the end anchor's, in prices or in pixels:
 * the end's at 0 and the start's at 1.
 */
export function fibonacciLevels(start: number, end: number): number[] {
  return FIBONACCI_LEVELS.map((ratio) => levelAt(start, end, ratio));
}

/** The value `ratio` of the way back from `end` to `start`. */
const levelAt = (start: number, end: number, ratio: number) => end + (start - end) * ratio;

/** The levels' span across the plot: the anchors' in time, or on to the right edge. */
function span(a: { x: number }, b: { x: number }, extendRight: boolean, width: number) {
  return { left: Math.min(a.x, b.x), right: extendRight ? width : Math.max(a.x, b.x) };
}

export const fibonacciRetracement = defineDrawingTool({
  type: "fibonacci",
  name: "Fibonacci retracement",
  icon: TextAlignJustifyCenterIcon,
  category: DRAWING_CATEGORIES.fibonacci,
  anchors: 2,
  options: {
    showPrices: { kind: "toggle", label: "Show prices", default: true },
    extendRight: {
      kind: "toggle",
      label: "Extend levels right",
      default: false,
    },
  },
  draw: ({ points: [a, b], anchors: [start, end], options }, env) => {
    if (!a || !b || !start || !end) return;
    const { ctx, theme } = env;
    const { left, right } = span(a, b, options.extendRight, env.width);
    const levels = FIBONACCI_LEVELS.map((ratio) => ({
      ratio,
      y: levelAt(a.y, b.y, ratio),
      price: levelAt(start.price, end.price, ratio),
    }));
    // Every other gap between levels is shaded.
    fill(
      env,
      () => {
        levels.forEach(({ y }, index) => {
          const above = levels[index - 1];
          if (index % 2 === 1 && above)
            ctx.fillRect(left, Math.min(above.y, y), right - left, Math.abs(y - above.y));
        });
      },
      0.04,
    );
    ctx.textBaseline = "bottom";
    ctx.textAlign = "left";
    for (const { ratio, y, price } of levels) {
      segment(env, { x: left, y }, { x: right, y }, { width: 1 });
      ctx.fillStyle = theme.text;
      const label = options.showPrices ? `${ratio} (${env.format(price)})` : `${ratio}`;
      ctx.fillText(label, left + 4, y - 3);
    }
    segment(env, a, b, { width: 1, dash: GUIDE_DASH, color: theme.text });
  },
  hit: ({ points: [a, b], options }, point, tolerance, area) => {
    if (!a || !b) return false;
    const { left, right } = span(a, b, options.extendRight, area.width);
    if (point.x < left - tolerance || point.x > right + tolerance) return false;
    if (near(point, a, b, tolerance)) return true;
    return fibonacciLevels(a.y, b.y).some((y) => Math.abs(point.y - y) <= tolerance);
  },
});
