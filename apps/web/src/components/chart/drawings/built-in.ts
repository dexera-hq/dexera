// The drawing tools Dexera ships, in the toolbox's order: a category's first tool is the one its
// button shows until another is picked. Add one by writing its definition in its own file and
// listing it here; placing, selecting, moving and storing need no change.
import { parallelChannel } from "./channel";
import type { DrawingTool } from "./drawing-tool";
import { fibonacciRetracement } from "./fibonacci";
import { horizontalLine } from "./horizontal";
import { pencil } from "./pencil";
import { rectangle } from "./rectangle";
import { trendLine } from "./trend";

export const BUILT_IN_DRAWING_TOOLS: readonly DrawingTool[] = [
  trendLine,
  horizontalLine,
  parallelChannel,
  fibonacciRetracement,
  rectangle,
  pencil,
];
