import { LinerIcon } from "@hugeicons/core-free-icons";
import { DRAWING_CATEGORIES, defineDrawingTool, extend, near, segment } from "./drawing-tool";

/** A straight line between two anchors, optionally running on past either one. */
export const trendLine = defineDrawingTool({
  type: "trend",
  name: "Trend line",
  icon: LinerIcon,
  category: DRAWING_CATEGORIES.lines,
  anchors: 2,
  options: {
    extendLeft: { kind: "toggle", label: "Extend left", default: false },
    extendRight: { kind: "toggle", label: "Extend right", default: false },
  },
  draw: ({ points: [a, b], options }, env) => {
    if (!a || !b) return;
    segment(env, ...extend(a, b, options.extendLeft, options.extendRight, env));
  },
  hit: ({ points: [a, b], options }, point, tolerance, area) => {
    if (!a || !b) return false;
    return near(point, ...extend(a, b, options.extendLeft, options.extendRight, area), tolerance);
  },
});
