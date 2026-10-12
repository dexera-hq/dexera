import { ChartColumnIcon } from "@hugeicons/core-free-icons";
import { formatVolume } from "@/lib/market-format";
import { closedUp } from "../math";
import type { ChartBar } from "../types";
import { pick } from "./compute";
import { defineIndicator, INDICATOR_CATEGORIES } from "./indicator";

/** The volume's name in the legend and on the scale. */
const SHORT = "Vol";

/** Each bar's traded volume, green or red with the bar, along the bottom of the price pane. */
export const volume = defineIndicator({
  type: "volume",
  name: "Volume",
  icon: ChartColumnIcon,
  category: INDICATOR_CATEGORIES.volume,
  description: "How much traded in each bar, colored by whether it closed up or down.",
  keywords: [SHORT],
  placement: "strip",
  accent: false,
  byDefault: true,
  options: {},
  label: () => SHORT,
  create: () => {
    let bars: readonly ChartBar[] = [];
    const values: number[] = [];
    const direction = (index: number) => {
      const bar = bars[index];
      return !bar || closedUp(bar) ? "up" : "down";
    };
    return {
      update: (next, from) => {
        bars = next;
        pick(next, (bar) => bar.volume, values, from);
      },
      plots: [
        {
          kind: "histogram",
          label: SHORT,
          values,
          color: direction,
          opacity: 0.28,
        },
      ],
      scale: { format: formatVolume },
    };
  },
});
