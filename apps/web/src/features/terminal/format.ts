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

/**
 * `text` cut to at most `max` characters. Like the API, it counts code points, so it never
 * splits a surrogate pair; a lone surrogate already in the text becomes U+FFFD, since the API's
 * JSON parser rejects one.
 */
export function clip(text: string, max: number): string {
  return Array.from(text.replace(/\p{Cs}/gu, "\uFFFD"))
    .slice(0, max)
    .join("");
}

/** The citation's link if it is `https`, which the API also enforces; otherwise none. */
export function sourceHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** The terminal's page heading, for assistive technology (the page shows the market instead). */
export const TERMINAL_TITLE = "Trading terminal";
