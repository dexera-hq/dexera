// The colors indicators and drawings are given. A color is stored as an index into the palette,
// so the theme decides what it looks like, or as a hex color the person picked, which stays the
// same in every theme.
import type { ChartTheme } from "./theme";

/** The theme tokens by palette index: the ink (the foreground), then the chart line colors. */
export const PALETTE = [
  "--foreground",
  "--chart-line-1",
  "--chart-line-2",
  "--chart-line-3",
  "--chart-line-4",
  "--chart-line-5",
] as const;

/** A tuple with each entry replaced by a `Value`, keeping its length. */
type Each<Tuple extends readonly unknown[], Value> = {
  -readonly [Index in keyof Tuple]: Value;
};

/** The palette resolved to colors the canvas can paint, in palette order. */
export type PaletteColors = Each<typeof PALETTE, string>;

/** The indices of a tuple, such as 0 | 1 | 2 for three entries. */
type IndexOf<Tuple extends readonly unknown[]> = Exclude<Partial<Tuple>["length"], Tuple["length"]>;

/** A color as stored: 0 is the ink, the others the chart line colors. */
export type PaletteIndex = IndexOf<typeof PALETTE>;

/** The ink: drawings start in it, and indicators drawn only in fixed colors keep it. */
export const INK: PaletteIndex = 0;

/** A color of the person's own, as `#RRGGBB` or `#RRGGBBAA` in capitals. */
export type HexColor = `#${string}`;

/** A color as stored: a palette index, which follows the theme, or a hex color of one's own. */
export type ChartColor = PaletteIndex | HexColor;

/** Every palette index, in order. */
const PALETTE_INDICES: readonly PaletteIndex[] = [...PALETTE.keys()].filter(isPaletteIndex);

/** The most colors a person keeps at hand in the color picker. */
export const MAX_SWATCHES = 7;

/** The swatches a chart starts with: the palette, so picking one keeps it following the theme. */
export const DEFAULT_SWATCHES: readonly ChartColor[] = PALETTE_INDICES;

const HEX = /^#[0-9A-F]{6}(?:[0-9A-F]{2})?$/;

/** Whether `value` is a hex color as stored: `#RRGGBB` or `#RRGGBBAA`, in capitals. */
function isHexColor(value: string): value is HexColor {
  return HEX.test(value);
}

/** How many line colors follow the ink. */
const LINES = PALETTE.length - 1;

export function isPaletteIndex(value: unknown): value is PaletteIndex {
  return (
    typeof value === "number" && Number.isInteger(value) && value >= 0 && value < PALETTE.length
  );
}

/** A stored color read back, with hex in capitals, or null when it is neither kind. */
export function parseChartColor(value: unknown): ChartColor | null {
  if (isPaletteIndex(value)) return value;
  if (typeof value !== "string") return null;
  const hex = value.toUpperCase();
  return isHexColor(hex) ? hex : null;
}

/** A picked hex color as stored: the palette index when it is a palette color in this theme. */
export function storedColor(theme: ChartTheme, hex: string): ChartColor {
  const upper = hex.toUpperCase();
  const index = theme.palette.indexOf(upper);
  if (isPaletteIndex(index)) return index;
  return parseChartColor(upper) ?? INK;
}

/** The line colors, in order: every palette index after the ink. */
const LINE_COLORS = PALETTE_INDICES.filter((index) => index !== INK);

/** The line color `steps` after `from`, wrapping past the last; the ink counts as the first. */
export function lineColor(from: PaletteIndex, steps: number): PaletteIndex {
  const at = (((Math.max(1, from) - 1 + steps) % LINES) + LINES) % LINES;
  // `at` is always within the line colors; the ink stands in only to satisfy the type.
  return LINE_COLORS[at] ?? INK;
}

/** The first line color not in `taken`, or the next in turn when every one is. */
export function nextColor(taken: readonly ChartColor[]): PaletteIndex {
  for (let steps = 0; steps < LINES; steps += 1) {
    const color = lineColor(1, steps);
    if (!taken.includes(color)) return color;
  }
  return lineColor(1, taken.length);
}

/**
 * The resolved color `steps` after `color`, for a second and third line in an instance's color
 * family. The ink and hex colors only stand for themselves: steps from them go to the line colors.
 */
export function chartColor(theme: ChartTheme, color: ChartColor, steps = 0): string {
  if (steps === 0) return typeof color === "string" ? color : theme.palette[color];
  return theme.palette[lineColor(typeof color === "string" ? INK : color, steps)];
}
