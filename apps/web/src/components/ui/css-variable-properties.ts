import type { CSSProperties } from "react";

export type CSSVariableProperties = CSSProperties & {
  [name: `--${string}`]: string | number | undefined;
};

export function cssVariables(properties: CSSVariableProperties): CSSProperties {
  return properties;
}
