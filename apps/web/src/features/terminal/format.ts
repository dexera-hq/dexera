import type { Instrument, Interval } from "@dexera/api-client";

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
  return TERMINAL_INTERVALS.some((interval) => interval === value);
}

/** "BTC perpetual" or "ETH/USDC". */
export function marketName(instrument: Instrument): string {
  return instrument.kind === "perpetual"
    ? `${instrument.base} perpetual`
    : `${instrument.base}/${instrument.quote}`;
}

// The viewer's locale, so the hour cycle (9:03 PM or 21:03) matches the chart's times.
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** "9:03 PM" or "21:03", in the viewer's locale and time zone. */
export function formatTime(epochMs: number): string {
  return timeFormat.format(epochMs);
}

const priceFormats = new Map<number, Intl.NumberFormat>();

export function formatPrice(value: number, decimals: number): string {
  let format = priceFormats.get(decimals);
  if (!format) {
    format = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    priceFormats.set(decimals, format);
  }
  return format.format(value);
}

const percentFormat = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});

export function formatChange(ratio: number): string {
  return percentFormat.format(ratio);
}

const compactFormat = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});

export function formatVolume(value: number): string {
  return compactFormat.format(value);
}

const relative = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
const steps: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "3 hours ago". */
export function formatAge(timeMs: number, nowMs: number): string {
  const elapsed = timeMs - nowMs;
  for (const [unit, size] of steps) {
    if (Math.abs(elapsed) >= size) return relative.format(Math.round(elapsed / size), unit);
  }
  return relative.format(0, "minute");
}

/**
 * `text` cut to at most `max` characters. Like the API, it counts code points, so it never
 * splits a surrogate pair; a lone surrogate already in the text becomes U+FFFD, since the API's
 * JSON parser rejects one.
 */
export function clip(text: string, max: number): string {
  const chars = Array.from(text.replace(/\p{Cs}/gu, "\uFFFD"));
  return chars.length > max ? chars.slice(0, max).join("") : chars.join("");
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
