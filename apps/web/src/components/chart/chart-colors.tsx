"use client";

import { createContext, type ReactNode, useContext } from "react";
import { ColorPicker, type ColorSwatch } from "@/components/arc/color-picker/color-picker";
import { type ChartColor, chartColor, MAX_SWATCHES, storedColor } from "./palette";
import { parseSwatches } from "./settings";
import type { ChartTheme } from "./theme";

/** What every color picker on one chart shares: the theme it resolves in and the kept swatches. */
export type ChartColors = {
  theme: ChartTheme;
  swatches: readonly ChartColor[];
  onSwatchesChange: (swatches: ChartColor[]) => void;
};

const ChartColorsContext = createContext<ChartColors | null>(null);

export function ChartColorsProvider({
  value,
  children,
}: {
  /** Null until the chart has read its theme; the pickers wait for it. */
  value: ChartColors | null;
  children: ReactNode;
}) {
  return <ChartColorsContext value={value}>{children}</ChartColorsContext>;
}

/** The chart's colors; null before the chart has read its theme. */
export function useChartColors() {
  return useContext(ChartColorsContext);
}

/**
 * Arc's color picker on a chart color, in place for a popover of the caller's, which `onDone`
 * closes. A palette color shows as the theme paints it, and a pick that matches one is stored as
 * its index, so it keeps following the theme. The swatches are the chart's own: saved, reordered
 * or removed here, they change on every picker.
 */
export function ChartColorPicker({
  value,
  onChange,
  onDone,
}: {
  value: ChartColor;
  onChange: (color: ChartColor) => void;
  onDone: () => void;
}) {
  const colors = useChartColors();
  if (!colors) return null;
  const { theme, swatches, onSwatchesChange } = colors;
  // A stored color is unique among the swatches, so it is also the swatch's id.
  const byId = new Map(swatches.map((color) => [String(color), color]));
  return (
    <ColorPicker
      value={chartColor(theme, value)}
      onValueChange={(hex) => onChange(storedColor(theme, hex))}
      background={theme.background}
      swatches={swatches.map(
        (color): ColorSwatch => ({ id: String(color), color: chartColor(theme, color) }),
      )}
      onSwatchesChange={(next) =>
        onSwatchesChange(
          parseSwatches(next.map((entry) => byId.get(entry.id) ?? storedColor(theme, entry.color))),
        )
      }
      maxSwatches={MAX_SWATCHES}
      inline
      onDone={onDone}
    />
  );
}
