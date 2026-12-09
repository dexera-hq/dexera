// How times read across the dashboard, and the arithmetic behind picking one.

export const SECOND_MS = 1000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

// The viewer's locale, so the hour cycle (9:03 PM or 21:03) matches the chart's times.
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** "9:03 PM" or "21:03", in the viewer's locale and time zone. */
export function formatTime(epochMs: number): string {
  return clock.format(epochMs);
}

const moment = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** "Tue, Oct 6, 2026, 04:50:01" in the viewer's locale and time zone. */
export function formatMoment(epochMs: number): string {
  return moment.format(epochMs);
}

const shortMoment = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** When something ends: its time today, with its day otherwise. */
export function formatUntil(epochMs: number): string {
  return (sameDay(epochMs, Date.now()) ? clock : shortMoment).format(epochMs);
}

const relative = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", DAY_MS],
  ["hour", HOUR_MS],
  ["minute", MINUTE_MS],
];

/** "in 3 days", "2 hours ago", "just now". */
export function relativeTime(timeMs: number, nowMs: number): string {
  const elapsed = timeMs - nowMs;
  for (const [unit, size] of units) {
    if (Math.abs(elapsed) >= size) return relative.format(Math.round(elapsed / size), unit);
  }
  return Math.abs(elapsed) < MINUTE_MS / 2
    ? "just now"
    : relative.format(Math.sign(elapsed), "minute");
}

/** "2d 14h", "5h 20m", "12m": how long until `atMs`, never below zero. */
export function timeLeft(atMs: number, nowMs: number): string {
  const left = Math.max(0, atMs - nowMs);
  const days = Math.floor(left / DAY_MS);
  const hours = Math.floor((left % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((left % HOUR_MS) / MINUTE_MS);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** "2m", "3h", "4d": compact ages for dense lists. */
export function shortAge(timeMs: number, nowMs: number): string {
  const elapsed = Math.max(0, nowMs - timeMs);
  if (elapsed < MINUTE_MS) return "now";
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)}m`;
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)}h`;
  return `${Math.floor(elapsed / DAY_MS)}d`;
}

/** How long is left to wait, as words: "8 seconds", "2 minutes", "3 hours". Rounded up, so it
 *  never promises too soon. */
export function waitText(ms: number): string {
  const [size, unit] =
    ms <= MINUTE_MS
      ? ([1_000, "second"] as const)
      : ms <= HOUR_MS
        ? ([MINUTE_MS, "minute"] as const)
        : ([HOUR_MS, "hour"] as const);
  const count = Math.max(1, Math.ceil(ms / size));
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** When a wait of `ms` ends, as a sentence. */
export const retryText = (ms: number) => `Try again in ${waitText(ms)}.`;

/** `value` in two digits, as clocks show hours, minutes and seconds. */
export const pad = (value: number) => String(value).padStart(2, "0");

// Times of day are "HH:mm" strings, as time pickers offer and forms keep them.

/** "HH:mm" for `minutes` after midnight. */
export function clockTime(minutes: number): string {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** The minutes after midnight of `time` ("HH:mm"); 0 when it is not one. */
export function minutesOf(time: string): number {
  const [hours = Number.NaN, minutes = Number.NaN] = time.split(":").map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : 0;
}

/** `day` at `time` ("HH:mm") in the viewer's time zone, as epoch milliseconds. */
export function atTime(day: Date, time: string): number {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutesOf(time)).getTime();
}

/** The time of day of `epochMs` in the viewer's time zone, as "HH:mm". */
export function timeOf(epochMs: number): string {
  const date = new Date(epochMs);
  return clockTime(date.getHours() * 60 + date.getMinutes());
}

// Calendar days are local: a `Date` at midnight in the viewer's time zone.

/** The day `date` falls on, at midnight. */
export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** The day `amount` days after `date` (before, when negative), at midnight. */
export function addDays(date: Date, amount: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);
}

/** The first day of the month `date` falls in. */
export function monthStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

/** The Monday on or before `date`, at midnight. */
export function startOfWeek(date: Date): Date {
  return addDays(date, -((date.getDay() + 6) % 7));
}

/** The same day `amount` months after `date` (before, when negative), or that month's last day
 *  when it is shorter, at midnight. */
export function addMonths(date: Date, amount: number): Date {
  const last = new Date(date.getFullYear(), date.getMonth() + amount + 1, 0).getDate();
  return new Date(date.getFullYear(), date.getMonth() + amount, Math.min(date.getDate(), last));
}

/** "2026-10-12": the day as a key that sorts and compares like the day. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The day a `dayKey` names. */
export function fromDayKey(key: string): Date {
  const [year = 1970, month = 1, day = 1] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

/** Whether `a` and `b` (dates or epoch milliseconds) fall on the same local day; false when
 *  either is missing. */
export function sameDay(a: Date | number | undefined, b: Date | number | undefined): boolean {
  return (
    a !== undefined && b !== undefined && new Date(a).toDateString() === new Date(b).toDateString()
  );
}
