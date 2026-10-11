// The series views Dexera ships, in the switch's order. Add one by writing its definition in its
// own file and listing it here.
import { candles } from "./candles";
import { line } from "./line";
import type { SeriesDefinition } from "./series";

export const BUILT_IN_SERIES: readonly SeriesDefinition[] = [candles, line];
