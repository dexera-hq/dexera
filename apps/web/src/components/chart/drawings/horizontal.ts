import { MinusSignIcon } from "@hugeicons/core-free-icons";
import { DRAWING_CATEGORIES, defineDrawingTool, segment, tag } from "./drawing-tool";

/** A line across the plot at one price, with the price tagged at the edge. */
export const horizontalLine = defineDrawingTool({
  type: "horizontal",
  name: "Horizontal line",
  icon: MinusSignIcon,
  category: DRAWING_CATEGORIES.lines,
  anchors: 1,
  options: {
    showPrice: { kind: "toggle", label: "Show price", default: true },
  },
  draw: ({ points: [a], anchors: [anchor], options }, env) => {
    if (!a || !anchor) return;
    segment(env, { x: 0, y: a.y }, { x: env.width, y: a.y }, { width: 1 });
    if (options.showPrice) tag(env, a.y, env.format(anchor.price));
  },
  hit: ({ points: [a] }, point, tolerance) => !!a && Math.abs(point.y - a.y) <= tolerance,
});
