// Time on the chart: which bars get a tick and what each says, the crosshair's time and the
// countdown to a candle's close. Pure apart from the locale.
import { DAY_MS, HOUR_MS, MINUTE_MS, pad } from "@/lib/time";

// In seconds, as bar times are.
const MINUTE = MINUTE_MS / 1000;
const HOUR = HOUR_MS / 1000;
const DAY = DAY_MS / 1000;

/** A tick: its fractional bar index, its label, and how significant its boundary is. */
export type TimeTick = { index: number; label: string; weight: number };

/** Steps between ticks: seconds for a fixed step, days or months for a calendar one. */
type Step = { seconds: number } | { days: number } | { months: number };

/** The widest step, also used for spans wider than every step. */
const LONGEST_STEP: Step = { months: 12 };

const STEPS: Step[] = [
  { seconds: MINUTE },
  { seconds: 5 * MINUTE },
  { seconds: 15 * MINUTE },
  { seconds: 30 * MINUTE },
  { seconds: HOUR },
  { seconds: 2 * HOUR },
  { seconds: 4 * HOUR },
  { seconds: 6 * HOUR },
  { seconds: 12 * HOUR },
  { days: 1 },
  { days: 2 },
  { days: 7 },
  { days: 14 },
  { months: 1 },
  { months: 3 },
  LONGEST_STEP,
];

const span = (step: Step) =>
  "seconds" in step ? step.seconds : "days" in step ? step.days * DAY : step.months * 30 * DAY;

const WEIGHT = { time: 1, day: 2, month: 3, year: 4 } as const;

function tickFormats(timeZone?: string): Record<keyof typeof WEIGHT, Intl.DateTimeFormat> {
  return {
    time: new Intl.DateTimeFormat(undefined, {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
    }),
    day: new Intl.DateTimeFormat(undefined, { day: "numeric", timeZone }),
    month: new Intl.DateTimeFormat(undefined, { month: "short", timeZone }),
    year: new Intl.DateTimeFormat(undefined, { year: "numeric", timeZone }),
  };
}
const formats = tickFormats();
const utcFormats = tickFormats("UTC");

const crosshairDay = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "2-digit",
});
const crosshairTime = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const replayTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** The crosshair's time label: the date for daily candles and longer, the time as well below. */
export function formatCrosshairTime(time: number, interval: number, utc = false): string {
  if (utc) return replayTime.format(time * 1000);
  return (interval >= DAY ? crosshairDay : crosshairTime).format(time * 1000);
}

/** The step for ticks at least `minGap` pixels apart, given the bar interval and spacing. */
function timeStep(interval: number, barSpacing: number, minGap: number): Step {
  const seconds = (minGap / Math.max(barSpacing, 0.01)) * interval;
  return STEPS.find((step) => span(step) >= seconds) ?? LONGEST_STEP;
}

type Calendar = {
  year: number;
  month: number;
  day: number;
  seconds: number;
  dayNumber: number;
};

function calendar(time: number, utc: boolean): Calendar {
  const date = new Date(time * 1000);
  const offset = utc ? 0 : date.getTimezoneOffset() * MINUTE;
  return {
    year: utc ? date.getUTCFullYear() : date.getFullYear(),
    month: utc ? date.getUTCMonth() : date.getMonth(),
    day: utc ? date.getUTCDate() : date.getDate(),
    seconds: time - offset,
    dayNumber: Math.floor((time - offset) / DAY),
  };
}

/** Whether `step` puts a tick between the bars at `previous` and `current`. */
function crosses(step: Step, previous: Calendar, current: Calendar): boolean {
  if ("seconds" in step) {
    return (
      Math.floor(current.seconds / step.seconds) !== Math.floor(previous.seconds / step.seconds)
    );
  }
  if ("days" in step) {
    if (current.dayNumber === previous.dayNumber) return false;
    if (step.days === 7 || step.days === 14) {
      // Mondays; every other one for two weeks. Day 4 of the epoch was a Monday.
      const week = Math.floor((current.dayNumber - 4) / 7);
      const previousWeek = Math.floor((previous.dayNumber - 4) / 7);
      return week !== previousWeek && week % (step.days / 7) === 0;
    }
    return (current.day - 1) % step.days === 0 || current.month !== previous.month;
  }
  if (current.month === previous.month && current.year === previous.year) return false;
  return current.month % step.months === 0;
}

/** The largest boundary a tick between `previous` and `current` starts, or null for none. */
function boundary(
  step: Step,
  previous: Calendar,
  current: Calendar,
  interval: number,
): keyof typeof WEIGHT | null {
  // A new year always gets a tick, whatever the step.
  if (current.year !== previous.year) return "year";
  if (!crosses(step, previous, current)) return null;
  if (current.month !== previous.month) return "month";
  if (current.dayNumber !== previous.dayNumber) return "day";
  return current.seconds % MINUTE === 0 || interval < MINUTE ? "time" : null;
}

/** The most bars a `TickCache` remembers before it starts over. */
const CACHE_LIMIT = 20_000;

/**
 * Each bar's tick (or none) kept between frames, so a pan or a fling reads the calendar only for
 * the bars it brings into view. It holds one step over one set of bars, and starts over when
 * either changes.
 */
export class TickCache {
  private key = "";
  private readonly ticks = new Map<number, TimeTick | null>();

  /** The ticks remembered for `key`, emptied first when it differs from the last. */
  for(key: string): Map<number, TimeTick | null> {
    if (key !== this.key || this.ticks.size > CACHE_LIMIT) {
      this.key = key;
      this.ticks.clear();
    }
    return this.ticks;
  }
}

/**
 * Ticks for the bars from `from` to `to` (inclusive indices, which may run past the data:
 * `timeAt` extrapolates). A tick's label names the largest boundary it starts: a year, a month,
 * a day or else the time. Ticks closer than `minGap` pixels to a more significant one are dropped.
 * A `cache` keeps each bar's tick for the bars at `version`, which `timeAt` reads.
 */
export function timeTicks(options: {
  from: number;
  to: number;
  utc?: boolean;
  timeAt: (index: number) => number;
  interval: number;
  barSpacing: number;
  minGap: number;
  cache?: { into: TickCache; version: number };
}): TimeTick[] {
  const { from, to, timeAt, interval, barSpacing, minGap, cache } = options;
  const utc = options.utc ?? false;
  const labels = utc ? utcFormats : formats;
  const step = timeStep(interval, barSpacing, minGap);
  const known = cache?.into.for(`${cache.version}:${interval}:${JSON.stringify(step)}`);
  const candidates: TimeTick[] = [];
  // The calendar of the bar before, when it was just read.
  let previous: Calendar | null = null;
  for (let index = from; index <= to; index += 1) {
    let tick = known?.get(index);
    if (tick === undefined) {
      const time = timeAt(index);
      const current = calendar(time, utc);
      const unit = boundary(step, previous ?? calendar(timeAt(index - 1), utc), current, interval);
      tick = unit && { index, label: labels[unit].format(time * 1000), weight: WEIGHT[unit] };
      known?.set(index, tick);
      previous = current;
    } else {
      previous = null;
    }
    if (tick) candidates.push(tick);
  }
  const accepted: TimeTick[] = [];
  const byWeight = candidates.slice().sort((a, b) => b.weight - a.weight || a.index - b.index);
  for (const tick of byWeight) {
    if (accepted.every((other) => Math.abs(other.index - tick.index) * barSpacing >= minGap)) {
      accepted.push(tick);
    }
  }
  return accepted.sort((a, b) => a.index - b.index);
}

/** "12:34" until the candle closes, "1:02:03" for an hour or more, "2d 4h" for days. */
export function countdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / DAY);
  const hours = Math.floor((total % DAY) / HOUR);
  const minutes = Math.floor((total % HOUR) / MINUTE);
  const seconds = total % MINUTE;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(minutes)}:${pad(seconds)}`;
}
