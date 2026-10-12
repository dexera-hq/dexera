import type { IconSvgElement } from "@hugeicons/react";

/** A free Hugeicons glyph, as plugins name their icon in the toolbox, switches and picker. */
export type ChartIcon = IconSvgElement;

/** What every chart plugin (series view, indicator, drawing tool) declares about itself. */
export type Plugin = {
  /** Stable and stored with people's settings and drawings: never rename a released one. */
  readonly type: string;
  /** Its name in the controls, such as "Candles", "Relative strength index" or "Trend line". */
  readonly name: string;
  readonly icon: ChartIcon;
};
