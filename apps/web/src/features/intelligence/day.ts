/** The day the Intelligence page shows, in the viewer's time zone, and the hours it is cut into. */
import { API_LIMITS } from "@dexera/api-client";
import { addDays, DAY_MS, formatTime, HOUR_MS, MINUTE_MS, sameDay, startOfDay } from "@/lib/time";

/** From local midnight to the next: 23 to 25 hours when the clocks change. */
export type DaySpan = { start: number; end: number };

export function spanOf(day: Date): DaySpan {
  const start = startOfDay(day);
  return { start: start.getTime(), end: addDays(start, 1).getTime() };
}

/** The oldest day stories are kept for. */
export const firstDay = (today: Date) => addDays(today, -API_LIMITS.news_retention_days + 1);

/** The furthest day the calendar looks ahead to. */
export const lastDay = (today: Date) => addDays(today, 365);

export const TODAY = "Today";

const short = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});
const shortWithYear = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});
const long = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });

/** "Today", "Yesterday", "Tomorrow", or the date, with the year once it is not this one. */
export function shortDayName(day: Date, today: Date) {
  if (sameDay(day, today)) return TODAY;
  if (sameDay(day, addDays(today, -1))) return "Yesterday";
  if (sameDay(day, addDays(today, 1))) return "Tomorrow";
  return (day.getFullYear() === today.getFullYear() ? short : shortWithYear).format(day);
}

/** "Monday, 7 December". */
export const longDayName = (day: Date) => long.format(day);

/** "2d 14h", "5h 20m", "12m": how long until `at`. */
export function timeLeft(at: number, now: number) {
  const left = Math.max(0, at - now);
  const days = Math.floor(left / DAY_MS);
  const hours = Math.floor((left % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((left % HOUR_MS) / MINUTE_MS);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** "Today", or the day in full. */
export const dayHeading = (day: Date, today: Date) =>
  sameDay(day, today) ? TODAY : longDayName(day);

// The API cuts a day into hour buckets from its start. A day the clocks change on has 23 or 25.

/** The hours the axes name: midnight, 6, noon and 18, each starting a quarter of the day. */
export const AXIS_HOURS = [0, 6, 12, 18] as const;
/** Stand-ins for the axis hours in skeletons, which show no digits. */
export const AXIS_SAMPLE = ["Night", "Morning", "Noon", "Evening"] as const;

/** When bucket `hour` of a day starting at `start` begins. */
export const hourStart = (start: number, hour: number) => start + hour * HOUR_MS;

/** "9:00 PM", when bucket `hour` begins. */
export const hourName = (start: number, hour: number) => formatTime(hourStart(start, hour));

/** "9:00 PM to 10:00 PM". */
export const hourRange = (start: number, hour: number) =>
  `${hourName(start, hour)} to ${hourName(start, hour + 1)}`;

/** Whether bucket `hour` has yet to begin at `now`. */
export const isAhead = (start: number, hour: number, now: number) => hourStart(start, hour) > now;

/** The bucket of `count` under a pointer at `x` across a box from `left`, `width` wide. */
export function bucketAt(x: number, left: number, width: number, count: number) {
  const share = (x - left) / Math.max(1, width);
  return Math.min(count - 1, Math.max(0, Math.floor(share * count)));
}
