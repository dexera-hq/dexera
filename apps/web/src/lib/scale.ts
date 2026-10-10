/** Numbers people pick in steps, such as the chime's volume or a Focus session's minutes. */
export type Scale = { min: number; max: number; step: number };

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** `value` on the scale's nearest step, held within its limits. */
export function snap(value: number, { min, max, step }: Scale): number {
  return clamp(Math.round((value - min) / step) * step + min, min, max);
}
