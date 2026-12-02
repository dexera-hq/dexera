import { PALETTE, type PaletteColors } from "./palette";

/** Chart colors resolved from Arc's semantic tokens, so the canvas follows the theme. */
export type ChartTheme = {
  background: string;
  /** Labels on the axes. */
  text: string;
  foreground: string;
  grid: string;
  border: string;
  crosshair: string;
  /** Behind the crosshair's axis labels. */
  label: string;
  up: string;
  down: string;
  warning: string;
  /** The colors indicators and drawings are given, by palette index (`palette.ts`), in hex. */
  palette: PaletteColors;
  font: string;
};

/**
 * Canvas needs concrete colors, while the tokens are oklch() values. Painting one pixel converts
 * any CSS color the browser supports into its red, green, blue and alpha bytes.
 */
function pixel(context: CanvasRenderingContext2D, color: string): [number, number, number, number] {
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = "#000";
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = context.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a];
}

function rgba(context: CanvasRenderingContext2D, color: string, alpha = 1): string {
  const [r, g, b, a] = pixel(context, color);
  return `rgba(${r}, ${g}, ${b}, ${((a / 255) * alpha).toFixed(3)})`;
}

/** As `#RRGGBB`, or `#RRGGBBAA` when not opaque: the form the color picker reads and writes. */
function hex(context: CanvasRenderingContext2D, color: string): string {
  const [r, g, b, a] = pixel(context, color);
  const bytes = a === 255 ? [r, g, b] : [r, g, b, a];
  return `#${bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

export function chartTheme(element: HTMLElement): ChartTheme {
  const style = getComputedStyle(element);
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  // A browser without a 2D canvas gets the tokens as written.
  const read = (
    name: string,
    convert: (context: CanvasRenderingContext2D, value: string) => string,
  ) => {
    const value = style.getPropertyValue(name).trim();
    return context ? convert(context, value) : value;
  };
  const token = (name: string, alpha?: number) =>
    read(name, (context, value) => rgba(context, value, alpha));
  const tokenHex = (name: string) => read(name, hex);
  return {
    background: token("--background"),
    text: token("--text-muted"),
    foreground: token("--foreground"),
    grid: token("--border-subtle"),
    border: token("--border"),
    crosshair: token("--text-muted", 0.7),
    label: token("--surface-muted"),
    up: token("--market-up"),
    down: token("--market-down"),
    warning: token("--warning"),
    // `map` keeps the tuple's length but TypeScript types the result as a plain array.
    palette: PALETTE.map(tokenHex) as PaletteColors,
    font: style.fontFamily,
  };
}
