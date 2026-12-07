/** The day the Intelligence page shows, in the viewer's time zone. */
import { API_LIMITS } from "@dexera/api-client";
import { startOfDay } from "@/lib/time";

/** From local midnight to the next: 23 to 25 hours when the clocks change. */
export type DaySpan = { start: number; end: number };

export const addDays = (day: Date, amount: number) =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate() + amount);

export function spanOf(day: Date): DaySpan {
  const start = startOfDay(day);
  return { start: start.getTime(), end: addDays(start, 1).getTime() };
}

/** The oldest day stories are kept for. */
export const firstDay = (today: Date) => addDays(today, -API_LIMITS.news_retention_days + 1);
