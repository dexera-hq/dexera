/** Chart colors resolved from Arc's semantic tokens, so the canvas follows the theme. */
export type ChartTheme = {
  background: string;
  text: string;
  grid: string;
  border: string;
  crosshair: string;
  up: string;
  down: string;
  upVolume: string;
  downVolume: string;
  font: string;
};

/**
 * Canvas libraries need concrete colors, while the tokens are oklch() values. Painting one
 * pixel converts any CSS color the browser supports into rgba().
 */
function rgba(context: CanvasRenderingContext2D, color: string, alpha = 1): string {
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = "#000";
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = context.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${((a / 255) * alpha).toFixed(3)})`;
}

export function chartTheme(element: HTMLElement): ChartTheme {
  const style = getComputedStyle(element);
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const token = (name: string, alpha?: number) => {
    const value = style.getPropertyValue(name).trim();
    return context ? rgba(context, value, alpha) : value;
  };
  return {
    background: token("--background"),
    text: token("--text-muted"),
    grid: token("--border-subtle"),
    border: token("--border"),
    crosshair: token("--border-strong"),
    up: token("--market-up"),
    down: token("--market-down"),
    upVolume: token("--market-up", 0.3),
    downVolume: token("--market-down", 0.3),
    font: style.fontFamily,
  };
}
