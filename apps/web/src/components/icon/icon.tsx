import { HugeiconsIcon, type HugeiconsIconProps } from "@hugeicons/react";

/** Dexera's Hugeicons stroke, the one Arc's own icons use (`components/arc/lib/icons.tsx`). */
export const ICON_STROKE = 1.75;

/**
 * A free Hugeicons glyph at Dexera's stroke, 16px unless sized. Decorative: the control or text
 * beside it carries the meaning, so it is hidden from assistive technology.
 */
export function Icon({ size = 16, strokeWidth = ICON_STROKE, ...props }: HugeiconsIconProps) {
  return <HugeiconsIcon size={size} strokeWidth={strokeWidth} aria-hidden {...props} />;
}
