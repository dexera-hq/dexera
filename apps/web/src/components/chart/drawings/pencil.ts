import { PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { DRAWING_CATEGORIES, defineDrawingTool, nearPath, stroke } from "./drawing-tool";

/** A freehand stroke. The tool stays picked, so strokes can follow one another. */
export const pencil = defineDrawingTool({
  type: "pencil",
  name: "Pencil",
  icon: PencilEdit02Icon,
  category: DRAWING_CATEGORIES.freehand,
  anchors: "path",
  sticky: true,
  options: {
    thickness: {
      kind: "number",
      label: "Thickness",
      default: 2,
      min: 1,
      max: 8,
      step: 0.5,
    },
  },
  draw: ({ points, options }, env) => {
    const [first, ...rest] = points;
    if (!first) return;
    env.ctx.beginPath();
    env.ctx.moveTo(first.x, first.y);
    // A single press still leaves a dot.
    if (rest.length === 0) env.ctx.lineTo(first.x + 0.01, first.y);
    for (const point of rest) env.ctx.lineTo(point.x, point.y);
    stroke(env, options.thickness);
  },
  hit: ({ points, options }, point, tolerance) =>
    nearPath(point, points, tolerance + options.thickness / 2),
});
