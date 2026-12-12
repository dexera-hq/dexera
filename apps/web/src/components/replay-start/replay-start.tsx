"use client";

import { Button } from "@/components/arc/button/button";
import { DatePicker } from "@/components/arc/date-picker/date-picker";
import { Select } from "@/components/arc/select/select";
import { isoMinute } from "@/lib/replay";
import { addDays, dayKey, fromDayKey, HOUR_MS, pad } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import styles from "./replay-start.module.css";

const hours = Array.from({ length: 24 }, (_, n) => ({ value: pad(n), label: pad(n) }));
const minutes = Array.from({ length: 60 }, (_, n) => ({ value: pad(n), label: pad(n) }));

/** The calendar handles civil days. Construct the instant from their UTC date key. */
export function ReplayStart({
  minute,
  onChange,
}: {
  minute: string;
  onChange: (minute: string) => void;
}) {
  const now = useNow();
  const latest = isoMinute(now);
  const todayKey = latest.slice(0, 10);
  const today = fromDayKey(todayKey);
  const date = minute.slice(0, 10);
  const hour = minute.slice(11, 13);
  const part = minute.slice(14, 16);
  const recent = isoMinute(now - HOUR_MS);
  const choose = (key: string, time: string) => {
    const candidate = `${key}T${time}`;
    onChange(candidate > latest ? latest : candidate);
  };
  const time = minute.slice(11) || recent.slice(11);
  const isToday = date === todayKey;
  return (
    <div className={styles.start}>
      <div className={styles.fields}>
        <DatePicker
          label="Date (UTC)"
          value={date ? fromDayKey(date) : undefined}
          maxDate={today}
          today={today}
          onChange={(day) => (day ? choose(dayKey(day), time) : onChange(""))}
        />
        <Select
          label="Hour"
          value={hour}
          disabled={!date}
          onValueChange={(h) => choose(date, `${h}:${part}`)}
          options={isToday ? hours.filter((h) => h.value <= latest.slice(11, 13)) : hours}
        />
        <Select
          label="Minute"
          value={part}
          disabled={!date}
          onValueChange={(m) => choose(date, `${hour}:${m}`)}
          options={
            isToday && hour === latest.slice(11, 13)
              ? minutes.filter((m) => m.value <= latest.slice(14))
              : minutes
          }
        />
      </div>
      <div className={styles.presets}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => choose(todayKey, recent.startsWith(todayKey) ? recent.slice(11) : "00:00")}
        >
          Today
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => choose(dayKey(addDays(today, -1)), time)}
        >
          Yesterday
        </Button>
      </div>
    </div>
  );
}
