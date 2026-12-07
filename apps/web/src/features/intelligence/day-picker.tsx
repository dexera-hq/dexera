"use client";

import { ArrowLeft01Icon, ArrowRight01Icon, Calendar03Icon } from "@hugeicons/core-free-icons";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { Calendar } from "@/components/arc/calendar/calendar";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import { Icon } from "@/components/icon/icon";
import { sameDay } from "@/lib/time";
import { addDays } from "./day";
import styles from "./intelligence.module.css";

/** Days the strip shows at once. */
const STRIP = 7;

const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const full = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });

/** The last day of the strip that keeps `day` in view, as late as possible but never past today. */
const stripEnd = (day: Date, today: Date) => {
  const end = addDays(day, Math.floor(STRIP / 2));
  return end > today ? today : end;
};

/** A week of days to tap, arrows for earlier weeks, and a calendar for any day stories are kept. */
export function DayPicker({
  day,
  today,
  first,
  onChange,
}: {
  day: Date;
  today: Date;
  first: Date;
  onChange: (day: Date) => void;
}) {
  const reduced = useReducedMotion();
  const [end, setEnd] = useState(() => stripEnd(day, today));
  const [open, setOpen] = useState(false);
  const days = Array.from({ length: STRIP }, (_, index) => addDays(end, index - STRIP + 1));
  const pick = (next: Date) => {
    onChange(next);
    if (!days.some((shown) => sameDay(shown, next))) setEnd(stripEnd(next, today));
  };
  const earlier = addDays(end, -STRIP);
  const later = stripEnd(addDays(end, STRIP), today);

  return (
    <div className={styles.dayPicker}>
      <button
        type="button"
        className={styles.dayStep}
        aria-label="Earlier days"
        disabled={days[0] !== undefined && days[0] <= first}
        onClick={() => setEnd(earlier < first ? addDays(first, STRIP - 1) : earlier)}
      >
        <Icon icon={ArrowLeft01Icon} size={16} />
      </button>
      <LayoutGroup id="intelligence-day">
        <ul className={styles.days} aria-label="Day">
          {days.map((shown) => {
            const chosen = sameDay(shown, day);
            const isToday = sameDay(shown, today);
            return (
              <li key={shown.getTime()}>
                <button
                  type="button"
                  className={styles.day}
                  aria-pressed={chosen}
                  aria-label={isToday ? `Today, ${full.format(shown)}` : full.format(shown)}
                  disabled={shown < first}
                  onClick={() => pick(shown)}
                >
                  {chosen ? (
                    <motion.span
                      className={styles.daySelection}
                      layoutId="day"
                      transition={reduced ? { duration: 0 } : motionTokens.spring.morph}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className={styles.dayName} aria-hidden="true">
                    {isToday ? "Today" : weekday.format(shown)}
                  </span>
                  <span className={styles.dayNumber} aria-hidden="true">
                    {shown.getDate()}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </LayoutGroup>
      <button
        type="button"
        className={styles.dayStep}
        aria-label="Later days"
        disabled={sameDay(end, today)}
        onClick={() => setEnd(later)}
      >
        <Icon icon={ArrowRight01Icon} size={16} />
      </button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" className={styles.dayStep} aria-label="Choose a day">
            <Icon icon={Calendar03Icon} size={16} />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className={styles.calendar} aria-label="Choose a day">
          <Calendar
            value={day}
            minDate={first}
            maxDate={today}
            showToday
            onChange={(next) => {
              pick(next);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
