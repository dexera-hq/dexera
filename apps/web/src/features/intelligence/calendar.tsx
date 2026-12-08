"use client";

import type { CalendarEvent, EventKind } from "@dexera/api-client";
import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { type KeyboardEvent, useEffect, useMemo, useRef } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Icon } from "@/components/icon/icon";
import { Loading, SampleCircle } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import {
  addDays,
  DAY_MS,
  formatTime,
  HOUR_MS,
  MINUTE_MS,
  relativeTime,
  sameDay,
  startOfDay,
} from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { useNow } from "@/lib/use-now";
import { fetchCalendar } from "./api";
import styles from "./calendar.module.css";
import { EVENT_LABELS, IMPORTANCE_LABELS, NOTE_LABELS } from "./context-labels";
import { longDayName, shortDayName, TODAY } from "./day";
import { symbolOf } from "./labels";

/** A word for each kind on the board, where room is short. */
const SHORT_LABELS: Record<EventKind, string> = {
  rate_decision: "Fed",
  inflation: "CPI",
  jobs: "Jobs",
  positioning_release: "Positions",
  options_expiry: "Options",
  futures_expiry: "Futures",
};

/** How many major events the countdown shows. */
const COUNTDOWN = 3;
/** How far ahead the countdown looks for them. */
const COUNTDOWN_DAYS = 60;
/** Chips a day on the board shows before it counts the rest. */
const CHIPS = 2;
/** Markets an event in the day's sheet shows before it counts the rest. */
const SHOWN_MARKETS = 5;
/** The board always shows six weeks, so its height never changes from month to month. */
const BOARD_DAYS = 42;

const monthTitle = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const weekdayShort = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const shortDate = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** The Monday on or before `day`. */
const mondayOf = (day: Date) => addDays(startOfDay(day), -((day.getDay() + 6) % 7));

/** "2d 14h", "5h 20m", "12m": how long until `at`. */
function countdown(at: number, now: number) {
  const left = Math.max(0, at - now);
  const days = Math.floor(left / DAY_MS);
  const hours = Math.floor((left % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((left % HOUR_MS) / MINUTE_MS);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** Calendar: the next major events counting down, the month of the day shown with what each day
 *  holds, and that day's events in full. Picking a day here picks it for every tab. */
export function CalendarPanel({
  day,
  today,
  first,
  last,
  onDay,
}: {
  day: Date;
  today: Date;
  /** The earliest and latest days that can be picked. */
  first: Date;
  last: Date;
  onDay: (day: Date) => void;
}) {
  const boardStart = mondayOf(new Date(day.getFullYear(), day.getMonth(), 1));
  const from = boardStart.getTime();
  const board = useFetched(
    (signal) =>
      fetchCalendar({ start_ms: from, end_ms: addDays(boardStart, BOARD_DAYS).getTime() }, signal),
    "We couldn't load the calendar. Try again.",
    String(from),
  );
  return (
    <div className={styles.calendar}>
      <Countdown today={today} onDay={onDay} />
      <FetchedView
        state={board.state}
        label="Loading the calendar"
        sample={<BoardSample />}
        onRetry={board.reload}
      >
        {(page) => (
          <div className={styles.body} data-pending={board.pending || undefined}>
            <MonthBoard
              start={boardStart}
              day={day}
              today={today}
              first={first}
              last={last}
              events={page.events}
              onDay={onDay}
            />
            <DaySheet day={day} today={today} events={page.events} onDay={onDay} />
          </div>
        )}
      </FetchedView>
    </div>
  );
}

/** The next few high importance events, each counting down to the minute. */
function Countdown({ today, onDay }: { today: Date; onDay: (day: Date) => void }) {
  const now = useNow(MINUTE_MS / 2);
  const upcoming = useFetched(
    (signal) =>
      fetchCalendar(
        { start_ms: today.getTime(), end_ms: addDays(today, COUNTDOWN_DAYS).getTime() },
        signal,
      ),
    "We couldn't load what is coming up.",
  );
  if (upcoming.state.kind === "error") return null;
  const next =
    upcoming.state.kind === "ready"
      ? upcoming.state.data.events
          .filter((event) => event.importance === "high" && event.at_ms >= now)
          .slice(0, COUNTDOWN)
      : null;
  if (next && next.length === 0) return null;
  return (
    <ol className={styles.countdown} aria-label="Coming up">
      {next
        ? next.map((event) => (
            <li key={event.id}>
              <button
                type="button"
                className={styles.tile}
                data-kind={event.kind}
                aria-label={`${EVENT_LABELS[event.kind]}, in ${countdown(event.at_ms, now)}, ${longDayName(new Date(event.at_ms))} at ${formatTime(event.at_ms)}. Show the day.`}
                onClick={() => onDay(startOfDay(new Date(event.at_ms)))}
              >
                <span className={styles.tileKind}>{EVENT_LABELS[event.kind]}</span>
                <span className={styles.tileLeft}>{countdown(event.at_ms, now)}</span>
                <span className={styles.tileWhen}>
                  {shortDate.format(event.at_ms)}, {formatTime(event.at_ms)}
                </span>
              </button>
            </li>
          ))
        : Array.from({ length: COUNTDOWN }, (_, index) => (
            <li key={index} className={styles.tile}>
              <span className={styles.tileKind}>A major event</span>
              <span className={styles.tileLeft} skullet-block="">
                0d 0h
              </span>
              <span className={styles.tileWhen}>Some day</span>
            </li>
          ))}
    </ol>
  );
}

/** Events by the viewer's day. */
function byDay(events: readonly CalendarEvent[]) {
  const days = new Map<number, CalendarEvent[]>();
  for (const event of events) {
    const key = startOfDay(new Date(event.at_ms)).getTime();
    const list = days.get(key);
    if (list) list.push(event);
    else days.set(key, [event]);
  }
  return days;
}

/** The month of the day shown, six weeks from its first Monday. Every day is a button that picks
 *  it; the arrow keys move a day or a week, and the header's arrows a month. */
function MonthBoard({
  start,
  day,
  today,
  first,
  last,
  events,
  onDay,
}: {
  start: Date;
  day: Date;
  today: Date;
  first: Date;
  last: Date;
  events: readonly CalendarEvent[];
  onDay: (day: Date) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const days = useMemo(() => byDay(events), [events]);
  const cells = Array.from({ length: BOARD_DAYS }, (_, index) => addDays(start, index));
  const month = day.getMonth();
  const clamp = (next: Date) => (next < first ? first : next > last ? last : next);
  const shiftMonth = (by: number) => {
    const target = new Date(day.getFullYear(), day.getMonth() + by, 1);
    const lastOfMonth = new Date(target.getFullYear(), target.getMonth() + 1, 0);
    onDay(
      clamp(
        new Date(
          target.getFullYear(),
          target.getMonth(),
          Math.min(day.getDate(), lastOfMonth.getDate()),
        ),
      ),
    );
  };
  const before = new Date(day.getFullYear(), day.getMonth(), 0) < first;
  const after = new Date(day.getFullYear(), day.getMonth() + 1, 1) > last;

  // After a key moves the day, focus follows it onto its cell.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowLeft"
        ? -1
        : event.key === "ArrowRight"
          ? 1
          : event.key === "ArrowUp"
            ? -7
            : event.key === "ArrowDown"
              ? 7
              : 0;
    if (!step) return;
    event.preventDefault();
    const next = clamp(addDays(day, step));
    if (sameDay(next, day)) return;
    moved.current = true;
    onDay(next);
  };

  return (
    <section className={styles.board} aria-label={monthTitle.format(day)}>
      <header className={styles.boardHead}>
        <h2 className={styles.boardTitle}>{monthTitle.format(day)}</h2>
        <div className={styles.boardSteps}>
          <Tooltip content="Previous month" appearance="compact">
            <button
              type="button"
              className={styles.step}
              aria-label="Previous month"
              disabled={before}
              onClick={() => shiftMonth(-1)}
            >
              <Icon icon={ArrowLeft01Icon} size={16} />
            </button>
          </Tooltip>
          <Tooltip content="Next month" appearance="compact">
            <button
              type="button"
              className={styles.step}
              aria-label="Next month"
              disabled={after}
              onClick={() => shiftMonth(1)}
            >
              <Icon icon={ArrowRight01Icon} size={16} />
            </button>
          </Tooltip>
        </div>
      </header>
      <div className={styles.weekdays} aria-hidden="true">
        {cells.slice(0, 7).map((cell) => (
          <span key={cell.getTime()}>{weekdayShort.format(cell)}</span>
        ))}
      </div>
      <div ref={grid} className={styles.cells} onKeyDown={onKeyDown}>
        {cells.map((cell) => {
          const own = days.get(cell.getTime()) ?? [];
          const chosen = sameDay(cell, day);
          const major = own.some((event) => event.importance === "high");
          return (
            <button
              key={cell.getTime()}
              type="button"
              className={styles.cell}
              aria-pressed={chosen}
              tabIndex={chosen ? 0 : -1}
              disabled={cell < first || cell > last}
              data-outside={cell.getMonth() !== month || undefined}
              data-today={sameDay(cell, today) || undefined}
              data-past={cell < today || undefined}
              data-major={major || undefined}
              aria-label={`${longDayName(cell)}${own.length ? `: ${own.map((event) => EVENT_LABELS[event.kind]).join(", ")}` : ", nothing scheduled"}`}
              onClick={() => onDay(cell)}
            >
              <span className={styles.date}>{cell.getDate()}</span>
              {own.length ? (
                <span className={styles.chips} aria-hidden="true">
                  {own.slice(0, CHIPS).map((event) => (
                    <span
                      key={event.id}
                      className={styles.chip}
                      data-kind={event.kind}
                      data-importance={event.importance}
                    >
                      {SHORT_LABELS[event.kind]}
                    </span>
                  ))}
                  {own.length > CHIPS ? (
                    <span className={styles.chipMore}>+{own.length - CHIPS}</span>
                  ) : null}
                </span>
              ) : null}
              {own.length ? (
                <span className={styles.dots} aria-hidden="true">
                  {own.slice(0, 3).map((event) => (
                    <span key={event.id} className={styles.dot} data-kind={event.kind} />
                  ))}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <ul className={styles.legend} aria-label="Kinds of event">
        {(Object.keys(SHORT_LABELS) as EventKind[]).map((kind) => (
          <li key={kind} data-kind={kind}>
            {EVENT_LABELS[kind]}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The day shown, event by event along a rail; a quiet day points to its next event. */
function DaySheet({
  day,
  today,
  events,
  onDay,
}: {
  day: Date;
  today: Date;
  events: readonly CalendarEvent[];
  onDay: (day: Date) => void;
}) {
  const now = useNow();
  const start = day.getTime();
  const end = addDays(day, 1).getTime();
  const own = events.filter((event) => event.at_ms >= start && event.at_ms < end);
  const next = events.find((event) => event.at_ms >= end);
  const name = shortDayName(day, today);
  const near = name === TODAY || name === "Yesterday" || name === "Tomorrow";
  const distance = relativeTime(start, today.getTime());
  return (
    <section className={styles.sheet} aria-label={longDayName(day)}>
      <header className={styles.sheetHead}>
        <h2 className={styles.sheetTitle}>{longDayName(day)}</h2>
        <span className={styles.sheetWhen}>
          {near ? name : `${distance.slice(0, 1).toUpperCase()}${distance.slice(1)}`}
        </span>
      </header>
      {own.length ? (
        <ol className={styles.rail}>
          {own.map((event) => (
            <EventItem key={event.id} event={event} now={now} />
          ))}
        </ol>
      ) : (
        <div className={styles.quiet}>
          <p className={styles.quietTitle}>Nothing scheduled</p>
          {next ? (
            <button
              type="button"
              className={styles.quietNext}
              onClick={() => onDay(startOfDay(new Date(next.at_ms)))}
            >
              Next: {EVENT_LABELS[next.kind]}, {shortDate.format(next.at_ms)}
              <Icon icon={ArrowRight01Icon} size={14} />
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function EventItem({ event, now }: { event: CalendarEvent; now: number }) {
  const shown = event.markets.slice(0, SHOWN_MARKETS);
  const more = event.markets.length - shown.length;
  const past = event.at_ms < now;
  return (
    <li
      className={styles.item}
      data-kind={event.kind}
      data-importance={event.importance}
      data-past={past || undefined}
    >
      <span className={styles.itemTime}>{formatTime(event.at_ms)}</span>
      <span
        className={styles.itemMark}
        role="img"
        aria-label={IMPORTANCE_LABELS[event.importance]}
      />
      <span className={styles.itemBody}>
        <span className={styles.itemTitle}>
          {EVENT_LABELS[event.kind]}
          {event.note ? <Badge tone="neutral">{NOTE_LABELS[event.note]}</Badge> : null}
          {event.tentative ? <Badge tone="info">Expected</Badge> : null}
        </span>
        <span className={styles.itemMeta}>
          <span className={styles.itemImportance}>{IMPORTANCE_LABELS[event.importance]}</span>
          <span
            className={styles.itemMarkets}
            aria-label={`Usually moves ${event.markets.map(symbolOf).join(", ")}`}
          >
            {shown.map((market) => (
              <MarketLogo key={market} market={market} size={20} />
            ))}
            {more > 0 ? <span className={styles.itemMore}>+{more}</span> : null}
          </span>
        </span>
      </span>
    </li>
  );
}

/** Fixed filler with the board's layout. */
function BoardSample() {
  return (
    <div className={styles.body}>
      <div className={styles.board}>
        <div className={styles.boardHead}>
          <span className={styles.boardTitle}>Some month</span>
        </div>
        <div className={styles.cells}>
          {Array.from({ length: BOARD_DAYS }, (_, index) => (
            <span key={index} className={styles.cell}>
              <span className={styles.date}>{(index % 30) + 1}</span>
            </span>
          ))}
        </div>
      </div>
      <div className={styles.sheet}>
        <span className={styles.sheetTitle}>Some day</span>
        <ol className={styles.rail}>
          {Array.from({ length: 2 }, (_, index) => (
            <li key={index} className={styles.item}>
              <span className={styles.itemTime}>00:00</span>
              <SampleCircle size={10} />
              <span className={styles.itemBody}>
                <span className={styles.itemTitle}>A scheduled event</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** The tab before the reader's day is known. */
export function CalendarWaiting() {
  return (
    <Loading loading label="Loading the calendar" sample={<BoardSample />} fill={false}>
      {() => null}
    </Loading>
  );
}
