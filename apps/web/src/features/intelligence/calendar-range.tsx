"use client";

import type { CalendarEvent } from "@dexera/api-client";
import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { motion, useReducedMotion } from "motion/react";
import { useMemo } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { LoadingValue } from "@/components/loading/loading";
import type { CalendarRange } from "@/lib/intelligence-view";
import { addDays, sameDay, startOfWeek } from "@/lib/time";
import styles from "./calendar.module.css";
import { eventCount, eventsByDay } from "./calendar-model";
import { longDayName, monthDayName, nearWeekName, WEEKDAY_NAMES, weekSpanName } from "./day";

/** The highlight's corner radius in px: the strip's control radius less its 3px inset. */
const LIT_RADIUS = 15;

type DayCount = { all: number; high: number };

/** Events and high-impact events on each of `days`. */
function countByDay(events: readonly CalendarEvent[], days: readonly Date[]): DayCount[] {
  const byDay = eventsByDay(events);
  return days.map((day) => {
    const own = byDay.get(day.getTime()) ?? [];
    return { all: own.length, high: own.filter((event) => event.importance === "high").length };
  });
}

/**
 * The week around the picked day as one strip: the week button lists all seven days, a day lists
 * itself, all on one 36px rail. A single highlight stretches across the week or shrinks onto the
 * day, so the span the table lists is the span you see lit. Each day carries its count and a load
 * line under it, as long as its share of the busiest day and red when it holds high-impact events.
 */
export function RangeStrip({
  day,
  today,
  first,
  last,
  range,
  events,
  waiting,
  onDay,
  onRange,
}: {
  day: Date;
  today: Date;
  first: Date;
  last: Date;
  range: CalendarRange;
  /** The week's events once loaded, already filtered as the table filters them. */
  events: readonly CalendarEvent[] | null;
  /** The week is still loading: its counts wait as skeletons. False once it fails. */
  waiting: boolean;
  onDay: (day: Date) => void;
  onRange: (range: CalendarRange) => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const weekStart = startOfWeek(day).getTime();
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, index) => addDays(new Date(weekStart), index)),
    [weekStart],
  );
  const start = days[0] ?? new Date(weekStart);
  const counts = useMemo(() => (events ? countByDay(events, days) : null), [events, days]);
  const chosen = range === "day" ? days.findIndex((cell) => sameDay(cell, day)) : -1;
  const near = nearWeekName(start, today);
  const span = weekSpanName(start);
  const before = addDays(start, -1) < first;
  const after = addDays(start, 7) > last;
  const total = counts?.reduce((sum, count) => sum + count.all, 0);
  const thisWeek = sameDay(start, startOfWeek(today));

  const shift = (by: number) => {
    const next = addDays(day, by * 7);
    onDay(next < first ? first : next > last ? last : next);
  };

  const busiest = counts ? Math.max(1, ...counts.map((count) => count.all)) : 1;

  return (
    <div className={styles.strip} role="group" aria-label="Date range">
      <div className={styles.stripWeek}>
        <Tooltip content="Previous week" appearance="compact">
          <button
            type="button"
            className={styles.stripStep}
            aria-label="Previous week"
            disabled={before}
            onClick={() => shift(-1)}
          >
            <Icon icon={ArrowLeft01Icon} size={14} />
          </button>
        </Tooltip>
        <button
          type="button"
          className={styles.weekButton}
          aria-pressed={range === "week"}
          aria-label={`${near ?? "Week"}, ${span}${total === undefined ? "" : `, ${eventCount(total)}`}`}
          onClick={() => onRange("week")}
        >
          <span className={styles.weekName}>{near ?? `Week of ${monthDayName(start)}`}</span>
          <span className={styles.weekSpan}>
            {near ? span : null}
            {near && (total !== undefined || waiting) ? " · " : null}
            {total !== undefined ? (
              eventCount(total)
            ) : waiting ? (
              <LoadingValue width="6ch" />
            ) : null}
          </span>
        </button>
        <Tooltip content="Next week" appearance="compact">
          <button
            type="button"
            className={styles.stripStep}
            aria-label="Next week"
            disabled={after}
            onClick={() => shift(1)}
          >
            <Icon icon={ArrowRight01Icon} size={14} />
          </button>
        </Tooltip>
        {thisWeek ? null : (
          <button
            type="button"
            className={styles.stripToday}
            onClick={() => {
              onDay(today);
              onRange("day");
            }}
          >
            Today
          </button>
        )}
      </div>

      <div className={styles.stripDays}>
        <motion.span
          aria-hidden="true"
          className={styles.stripLit}
          // The radius is set here so Motion keeps it round while the layout animation scales.
          style={{
            gridColumn: chosen === -1 ? "1 / -1" : `${chosen + 1} / span 1`,
            borderRadius: LIT_RADIUS,
          }}
          layout={!reduced}
          transition={motionTokens.spring.morph}
        />
        {days.map((cell, index) => {
          const count = counts?.[index];
          const isToday = sameDay(cell, today);
          const out = cell < first || cell > last;
          const label = `${longDayName(cell)}${count ? `, ${eventCount(count.all)}${count.high ? `, ${count.high} high impact` : ""}` : ""}`;
          return (
            <button
              key={cell.getTime()}
              type="button"
              className={styles.stripDay}
              style={{ gridColumn: `${index + 1} / span 1` }}
              aria-pressed={index === chosen}
              aria-label={label}
              disabled={out}
              data-today={isToday || undefined}
              data-past={cell < today || undefined}
              data-lit={chosen === -1 || index === chosen || undefined}
              onClick={() => {
                onDay(cell);
                onRange("day");
              }}
            >
              <span className={styles.stripWeekday}>{WEEKDAY_NAMES[index]}</span>
              <span className={styles.stripInitial} aria-hidden="true">
                {WEEKDAY_NAMES[index]?.charAt(0)}
              </span>
              <span className={styles.stripDate}>{cell.getDate()}</span>
              {count ? (
                <span className={styles.stripCount} data-none={count.all === 0 || undefined}>
                  {count.all}
                </span>
              ) : waiting ? (
                <span className={styles.stripCount}>
                  <LoadingValue width="1ch" />
                </span>
              ) : null}
              <span
                className={styles.stripLoad}
                aria-hidden="true"
                data-high={count && count.high > 0 ? true : undefined}
                style={{ inlineSize: `${count ? (count.all / busiest) * 100 : 0}%` }}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
