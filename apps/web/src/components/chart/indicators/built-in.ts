// The indicators Dexera ships, in the picker's order. Add one by writing its definition in its
// own file and listing it here; the engine and the controls need no change.
import { bollingerBands } from "./bollinger";
import type { IndicatorDefinition } from "./indicator";
import { macd } from "./macd";
import { exponentialMovingAverage, simpleMovingAverage } from "./moving-averages";
import { relativeStrength } from "./rsi";
import { volume } from "./volume";
import { visibleRangeVolumeProfile } from "./volume-profile";

export const BUILT_IN_INDICATORS: readonly IndicatorDefinition[] = [
  volume,
  simpleMovingAverage,
  exponentialMovingAverage,
  bollingerBands,
  relativeStrength,
  macd,
  visibleRangeVolumeProfile,
];
