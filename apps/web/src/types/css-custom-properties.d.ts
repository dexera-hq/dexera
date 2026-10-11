// Styles may set CSS custom properties (`--swatch`, `--chip-hue`), which modules read through
// `var()`, without casting the whole style object.
import "react";

declare module "react" {
  interface CSSProperties {
    [property: `--${string}`]: string | number | undefined;
  }
}
