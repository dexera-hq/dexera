"use client";

import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowTurnBackwardIcon,
  Calendar03Icon,
} from "@hugeicons/core-free-icons";
import { useState } from "react";
import { Calendar } from "@/components/arc/calendar/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { addDays, sameDay } from "@/lib/time";
import { longDayName, shortDayName, TODAY, TOMORROW, YESTERDAY } from "./day";
import styles from "./intelligence.module.css";

/**
 * The day every tab shows: arrows step a day either way, the day's name opens a calendar with the
 * usual jumps above it, and a way back to today waits beside them, dimmed while on today.
 */
export function DayPicker({
  day,
  today,
  first,
  last,
  onChange,
}: {
  day: Date;
  today: Date;
  /** The oldest day stories are kept for. */
  first: Date;
  /** The furthest day that can be chosen: today, or later on the calendar. */
  last: Date;
  onChange: (day: Date) => void;
}) {
  const [open, setOpen] = useState(false);
  const isToday = sameDay(day, today);
  const earlier = addDays(day, -1);
  const later = addDays(day, 1);
  const ahead = last > today;
  const jumps = (
    ahead
      ? [
          { label: TODAY, day: today },
          { label: TOMORROW, day: addDays(today, 1) },
          { label: "In a week", day: addDays(today, 7) },
        ]
      : [
          { label: TODAY, day: today },
          { label: YESTERDAY, day: addDays(today, -1) },
          { label: "A week ago", day: addDays(today, -7) },
        ]
  ).filter((jump) => jump.day >= first && jump.day <= last);
  const pick = (next: Date) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <div className={styles.dayPicker}>
      <div className={styles.dayControl} role="group" aria-label="Day">
        {/* Always there and only dimmed on today, so the control never changes width and the
            header never rewraps when the day moves. */}
        <Tooltip content="Back to today" appearance="compact">
          <button
            type="button"
            className={`${styles.dayStep} ${styles.dayBack}`}
            aria-label="Back to today"
            disabled={isToday}
            onClick={() => onChange(today)}
          >
            <Icon icon={ArrowTurnBackwardIcon} size={16} />
          </button>
        </Tooltip>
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
              aria-label={`${isToday ? `${TODAY}, ` : ""}${longDayName(day)}. Choose a day`}
            >
              <Icon icon={Calendar03Icon} size={16} className={styles.dayIcon} />
              <span className={styles.dayLabel}>{shortDayName(day, today)}</span>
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
            <Calendar value={day} minDate={first} maxDate={last} onChange={pick} />
          </PopoverContent>
        </Popover>
        <Tooltip content="Next day" appearance="compact">
          <button
            type="button"
            className={styles.dayStep}
            aria-label="Next day"
            disabled={later > last}
            onClick={() => onChange(later)}
          >
            <Icon icon={ArrowRight01Icon} size={16} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
