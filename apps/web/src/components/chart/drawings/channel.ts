import { ParallelogramIcon } from "@hugeicons/core-free-icons";
import { GUIDE_DASH } from "../frame";
import type { Point } from "../types";
import { DRAWING_CATEGORIES, defineDrawingTool, fill, near, segment, yAt } from "./drawing-tool";

/** The channel's second line: the first moved by the third anchor's offset in price. */
function parallel([a, b, c]: readonly Point[]): [Point, Point] | null {
  if (!a || !b || !c) return null;
  // The offset is taken where the third anchor sits along the first line.
  const offset = c.y - yAt(a, b, c.x);
  return [
    { x: a.x, y: a.y + offset },
    { x: b.x, y: b.y + offset },
  ];
}

/**
 * Two parallel lines: the first through two anchors, the second through a third. Placed with a
 * drag (or two clicks) for the first line, then a click for the width.
 */
export const parallelChannel = defineDrawingTool({
  type: "channel",
  name: "Parallel channel",
  icon: ParallelogramIcon,
  category: DRAWING_CATEGORIES.lines,
  anchors: 3,
  options: {
    fill: { kind: "toggle", label: "Fill", default: true },
    middle: { kind: "toggle", label: "Middle line", default: true },
  },
  draw: ({ points, options }, env) => {
    const [a, b] = points;
    if (!a || !b) return;
    const { ctx } = env;
    segment(env, a, b);
    const other = parallel(points);
    if (!other) return;
    const [c, d] = other;
    if (options.fill) {
      fill(
        env,
        () => {
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.lineTo(d.x, d.y);
          ctx.lineTo(c.x, c.y);
          ctx.closePath();
          ctx.fill();
        },
        0.06,
      );
    }
    segment(env, c, d);
    if (options.middle) {
      const middle = (p: Point, q: Point) => ({ x: p.x, y: (p.y + q.y) / 2 });
      segment(env, middle(a, c), middle(b, d), { width: 1, dash: GUIDE_DASH });
    }
  },
  hit: ({ points, options }, point, tolerance) => {
    const [a, b] = points;
    if (!a || !b) return false;
    if (near(point, a, b, tolerance)) return true;
    const other = parallel(points);
    if (!other) return false;
    const [c, d] = other;
    if (near(point, c, d, tolerance)) return true;
    if (!options.fill || b.x === a.x) return false;
    // Inside the fill: between the two lines, within the anchors' span in time.
    if (point.x < Math.min(a.x, b.x) || point.x > Math.max(a.x, b.x)) return false;
    const first = yAt(a, b, point.x);
    const second = yAt(c, d, point.x);
    return point.y >= Math.min(first, second) && point.y <= Math.max(first, second);
  },
});
