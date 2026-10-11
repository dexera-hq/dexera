import { PulseIcon } from "@hugeicons/core-free-icons";
import { rsiOf } from "./compute";
import { defineIndicator, INDICATOR_CATEGORIES } from "./indicator";
import { lengthOption, priceInput, sourceOption } from "./inputs";

/** Relative strength index in its own pane, on a fixed 0 to 100 scale with two guide levels. */
export const relativeStrength = defineIndicator({
  type: "rsi",
  name: "Relative strength index",
  icon: PulseIcon,
  category: INDICATOR_CATEGORIES.momentum,
  description:
    "Momentum from 0 to 100; above the upper level reads overbought, below the lower oversold.",
  keywords: ["RSI", "oscillator", "overbought", "oversold"],
  placement: "pane",
  options: {
    length: lengthOption(14),
    source: sourceOption(),
    upper: {
      kind: "number",
      label: "Upper level",
      default: 70,
      min: 50,
      max: 100,
      step: 1,
    },
    lower: {
      kind: "number",
      label: "Lower level",
      default: 30,
      min: 0,
      max: 50,
      step: 1,
    },
  },
  label: (options) => `RSI ${options.length}`,
  create: (options) => {
    const prices = priceInput(options.source);
    const values: number[] = [];
    const gains: number[] = [];
    const losses: number[] = [];
    return {
      update: (bars, from) => {
        prices.update(bars, from);
        rsiOf(prices.values, options.length, values, gains, losses, from);
      },
      plots: [
        { kind: "zone", from: options.lower, to: options.upper },
        { kind: "level", value: options.upper },
        { kind: "level", value: options.lower },
        {
          kind: "line",
          label: "RSI",
          values,
          color: "accent",
          format: (value) => value.toFixed(1),
        },
      ],
      scale: {
        range: { min: 0, max: 100 },
        ticks: [options.lower, options.upper],
        format: (value) => value.toFixed(0),
      },
    };
  },
});
