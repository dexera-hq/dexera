import { type Interval, isOneOf } from "@dexera/api-client";

/** Intervals offered in the terminal, shortest first. */
export const TERMINAL_INTERVALS = [
  "1m",
  "15m",
  "1h",
  "4h",
  "1d",
] as const satisfies readonly Interval[];
export type TerminalInterval = (typeof TERMINAL_INTERVALS)[number];
export const DEFAULT_INTERVAL: TerminalInterval = "1h";

export function isTerminalInterval(value: unknown): value is TerminalInterval {
  return isOneOf(TERMINAL_INTERVALS, value);
}
