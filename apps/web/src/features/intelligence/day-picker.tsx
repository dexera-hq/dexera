"use client";

import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Calendar03Icon,
} from "@hugeicons/core-free-icons";
import { useState } from "react";
import { Calendar } from "@/components/arc/calendar/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { sameDay } from "@/lib/time";
import { addDays } from "./day";
import styles from "./intelligence.module.css";

const short = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});
const full = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const withYear = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** "Today", "Yesterday", or the date, with the year once it is not this one. */
export function dayName(day: Date, today: Date) {
  if (sameDay(day, today)) return "Today";
  if (sameDay(day, addDays(today, -1))) return "Yesterday";
  return (day.getFullYear() === today.getFullYear() ? short : withYear).format(day);
}

/**
 * The day shown: arrows step a day either way, the day's name opens a calendar with the usual
 * jumps above it, and a way back to today appears once the page has left it.
 */
export function DayPicker({
  day,
  today,
  first,
  onChange,
}: {
  day: Date;
  today: Date;
  /** The oldest day stories are kept for. */
  first: Date;
  onChange: (day: Date) => void;
}) {
  const [open, setOpen] = useState(false);
  const isToday = sameDay(day, today);
  const earlier = addDays(day, -1);
  const later = addDays(day, 1);
  const jumps = [
    { label: "Today", day: today },
    { label: "Yesterday", day: addDays(today, -1) },
    { label: "A week ago", day: addDays(today, -7) },
  ].filter((jump) => jump.day >= first);
  const pick = (next: Date) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <div className={styles.dayPicker}>
      {isToday ? null : (
        <button type="button" className={styles.dayToday} onClick={() => onChange(today)}>
          Back to today
        </button>
      )}
      <div className={styles.dayControl} role="group" aria-label="Day">
        <Tooltip content="Previous day" appearance="compact">
          <button
            type="button"
            className={styles.dayStep}
            aria-label="Previous day"
            disabled={earlier < first}
            onClick={() => onChange(earlier)}
          >
            <Icon icon={ArrowLeft01Icon} size={16} />
          </button>
        </Tooltip>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className={styles.dayButton}
              aria-label={`${isToday ? "Today, " : ""}${full.format(day)}. Choose a day`}
            >
              <Icon icon={Calendar03Icon} size={16} className={styles.dayIcon} />
              <span className={styles.dayLabel}>{dayName(day, today)}</span>
              <Icon icon={ArrowDown01Icon} size={14} className={styles.filterCaret} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className={styles.calendar} aria-label="Choose a day">
            <div className={styles.dayJumps} role="group" aria-label="Jump to">
              {jumps.map((jump) => (
                <button
                  key={jump.label}
                  type="button"
                  className={styles.dayJump}
                  aria-pressed={sameDay(jump.day, day)}
                  onClick={() => pick(jump.day)}
                >
                  {jump.label}
                </button>
              ))}
            </div>
            <Calendar value={day} minDate={first} maxDate={today} onChange={pick} />
          </PopoverContent>
        </Popover>
        <Tooltip content="Next day" appearance="compact">
          <button
            type="button"
            className={styles.dayStep}
            aria-label="Next day"
            disabled={isToday}
            onClick={() => onChange(later)}
          >
            <Icon icon={ArrowRight01Icon} size={16} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
