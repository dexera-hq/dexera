import { ChartLineData01Icon } from "@hugeicons/core-free-icons";
import { type Frame, strokeValues } from "../frame";
import { closeOf, rangeOf, type SeriesDefinition } from "./series";

/** The price line is the chart's strongest mark, heavier than indicator lines. */
const SERIES_LINE_WIDTH = 2;

/** The closes as one line, ending at the eased live price. */
function drawLine(frame: Frame) {
  const { bars, theme } = frame;
  strokeValues(
    frame,
    (index) => {
      const bar = bars[index];
      return bar && closeOf(frame, index, bar);
    },
    theme.foreground,
    SERIES_LINE_WIDTH,
  );
}

export const line: SeriesDefinition = {
  type: "line",
  name: "Line",
  icon: ChartLineData01Icon,
  range: (bars, from, to, last) => rangeOf(bars, from, to, last, (bar) => [bar.close, bar.close]),
  draw: drawLine,
  ripple: true,
};
