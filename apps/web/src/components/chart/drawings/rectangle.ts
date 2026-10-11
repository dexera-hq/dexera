import { RectangleHorizontalIcon } from "@hugeicons/core-free-icons";
import { box, DRAWING_CATEGORIES, defineDrawingTool, fill, stroke } from "./drawing-tool";

export const rectangle = defineDrawingTool({
  type: "rectangle",
  name: "Rectangle",
  icon: RectangleHorizontalIcon,
  category: DRAWING_CATEGORIES.shapes,
  anchors: 2,
  options: {
    fill: { kind: "toggle", label: "Fill", default: true },
  },
  draw: ({ points: [a, b], options }, env) => {
    if (!a || !b) return;
    const { left, right, top, bottom } = box(a, b);
    if (options.fill)
      fill(env, () => env.ctx.fillRect(left, top, right - left, bottom - top), 0.07);
    env.ctx.beginPath();
    env.ctx.rect(left, top, right - left, bottom - top);
    stroke(env, 1.25);
  },
  hit: ({ points: [a, b], options }, point, tolerance) => {
    if (!a || !b) return false;
    const { left, right, top, bottom } = box(a, b);
    const inside =
      point.x >= left - tolerance &&
      point.x <= right + tolerance &&
      point.y >= top - tolerance &&
      point.y <= bottom + tolerance;
    if (!inside) return false;
    // An empty rectangle is held by its edges, so what is inside it stays reachable.
    if (options.fill) return true;
    return (
      Math.abs(point.x - left) <= tolerance ||
      Math.abs(point.x - right) <= tolerance ||
      Math.abs(point.y - top) <= tolerance ||
      Math.abs(point.y - bottom) <= tolerance
    );
  },
});
