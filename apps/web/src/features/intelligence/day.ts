/** The day the Intelligence page shows, in the viewer's time zone, the hours it is cut into, and
 *  every way the page names a date. */
import { API_LIMITS } from "@dexera/api-client";
import { clamp } from "@/lib/scale";
import { addDays, DAY_MS, formatTime, HOUR_MS, sameDay, startOfDay, startOfWeek } from "@/lib/time";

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
export const YESTERDAY = "Yesterday";
export const TOMORROW = "Tomorrow";

/** A day next to today, by name. */
type NearDayName = typeof YESTERDAY | typeof TODAY | typeof TOMORROW;

const NEAR_DAYS: readonly (readonly [offset: number, name: NearDayName])[] = [
  [-1, YESTERDAY],
  [0, TODAY],
  [1, TOMORROW],
];

/** "Yesterday", "Today" or "Tomorrow" for a day next to today; none further off. */
export function nearDayName(day: Date, today: Date): NearDayName | undefined {
  return NEAR_DAYS.find(([offset]) => sameDay(day, addDays(today, offset)))?.[1];
}

/** "This week", "Next week" or "Last week" for the week starting at `start`; none further off. */
export function nearWeekName(start: Date, today: Date): string | undefined {
  const weeks = Math.round((start.getTime() - startOfWeek(today).getTime()) / (7 * DAY_MS));
  return weeks === 0
    ? "This week"
    : weeks === 1
      ? "Next week"
      : weeks === -1
        ? "Last week"
        : undefined;
}

const monthDay = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** "Dec 7": a day's month and date. */
export const monthDayName = (day: Date) => monthDay.format(day);

/** "Dec 7 to 13", or "Nov 30 to Dec 6" across a month, for the week starting at `start`. */
export function weekSpanName(start: Date): string {
  const end = addDays(start, 6);
  const to = end.getMonth() === start.getMonth() ? String(end.getDate()) : monthDay.format(end);
  return `${monthDay.format(start)} to ${to}`;
}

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
const month = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const utcShort = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const utcFull = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "Mon, Dec 7": a day, or a moment's day, in short. */
export const shortDate = (at: Date | number) => short.format(at);

/** "Today", "Yesterday", "Tomorrow", or the date, with the year once it is not this one. */
export function shortDayName(day: Date, today: Date) {
  return (
    nearDayName(day, today) ??
    (day.getFullYear() === today.getFullYear() ? short : shortWithYear).format(day)
  );
}

/** "Monday, 7 December". */
export const longDayName = (day: Date) => long.format(day);

/** "Today", or the day in full. */
export const dayHeading = (day: Date, today: Date) =>
  sameDay(day, today) ? TODAY : longDayName(day);

/** "December 2026". */
export const monthTitle = (day: Date) => month.format(day);

/** "Monday": a moment's weekday. */
export const weekdayName = (at: Date | number) => weekday.format(at);

/** "7 Dec" for a UTC calendar date, such as a report's or a statistics week's. */
export const utcShortDate = (at: number) => utcShort.format(at);

/** "7 Dec 2026" for a UTC calendar date. */
export const utcFullDate = (at: number) => utcFull.format(at);

// Names of months and weekdays come from a year that began on a Monday: any such year names them
// alike, and the statistics count weeks and weekdays from Monday in UTC too.
const NAMING_YEAR = 2001;

function monthNames(width: "short" | "long") {
  const format = new Intl.DateTimeFormat(undefined, { month: width, timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, index) => format.format(Date.UTC(NAMING_YEAR, index, 1)));
}

/** "Jan" to "Dec", in the viewer's language, January first. */
export const MONTH_NAMES = monthNames("short");
/** "January" to "December". */
export const MONTH_LONG_NAMES = monthNames("long");

const weekdays = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
/** "Mon" to "Sun", Monday first, as the statistics and the calendar's board are. */
export const WEEKDAY_NAMES = Array.from({ length: 7 }, (_, index) =>
  weekdays.format(Date.UTC(NAMING_YEAR, 0, 1 + index)),
);

/** "Week 49, Dec 3": a statistics week, counted from 1 January, by the day it starts on. */
export function weekName(week: number) {
  const start = new Date(Date.UTC(NAMING_YEAR, 0, 1 + week * 7));
  return `Week ${week + 1}, ${MONTH_NAMES[start.getUTCMonth()]} ${start.getUTCDate()}`;
}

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
  return clamp(Math.floor(share * count), 0, count - 1);
}
