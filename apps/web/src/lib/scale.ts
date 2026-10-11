/** Numbers people pick in steps, such as the chime's volume or a Focus session's minutes. */
export type Scale = { min: number; max: number; step: number };

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** `value` on the scale's nearest step, held within its limits. */
export function snap(value: number, { min, max, step }: Scale): number {
  const stepped = Math.round((value - min) / step) * step + min;
  // Fractional steps leave floating point noise, such as 0.30000000000000004 for 0.3.
  return clamp(Number(stepped.toFixed(10)), min, max);
}

/** Whether `value` is a number other than NaN or an infinity, as untrusted input is checked. */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Whether `value` is a finite number within the scale's limits (on a step or not). */
export function within(value: unknown, { min, max }: Scale): value is number {
  return isFiniteNumber(value) && value >= min && value <= max;
}
