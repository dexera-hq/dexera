"use client";

import type { CalendarEvent, InstrumentId } from "@dexera/api-client";
import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { type KeyboardEvent, useEffect, useMemo, useRef } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Icon } from "@/components/icon/icon";
import { LoadingSample, type LoadingSampleProps } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { clamp } from "@/lib/scale";
import {
  addDays,
  addMonths,
  monthStart,
  relativeTime,
  sameDay,
  startOfDay,
  startOfWeek,
  timeLeft,
} from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { useNow } from "@/lib/use-now";
import { fetchCalendar } from "./api";
import styles from "./calendar.module.css";
import {
  eventLabel,
  eventShortLabel,
  eventTime,
  IMPORTANCE_LABELS,
  NOTE_LABELS,
} from "./context-labels";
import { longDayName, monthTitle, nearDayName, shortDate, WEEKDAY_NAMES } from "./day";
import { symbolOf } from "./labels";

/** How many major events the countdown shows. */
const COUNTDOWN = 3;
/** How far ahead the countdown looks for them. */
const COUNTDOWN_DAYS = 60;
/** Chips a day on the board has room for. With more events, the last one counts the rest, so
 *  every day is as tall as the next and the board keeps its height whatever the month holds. */
const CHIPS = 2;
/** Markets an event in the day's sheet shows before it counts the rest. */
const SHOWN_MARKETS = 5;
/** The board always shows six weeks, so its height never changes from month to month. */
const BOARD_DAYS = 42;

/** The skeleton of the board and its label, also shown before the reader's day is known. */
export const CALENDAR_WAIT: LoadingSampleProps = {
  label: "Loading the calendar",
  sample: <BoardSample />,
};

/** Calendar: the next major events counting down, the month of the day shown with what each day
 *  holds, and that day's events in full. Picking a day here picks it for every tab. */
export function CalendarPanel({
  day,
  today,
  first,
  last,
  market,
  onDay,
}: {
  day: Date;
  /** The market followed: only the events that usually move it. */
  market: InstrumentId | null;
  today: Date;
  /** The earliest and latest days that can be picked. */
  first: Date;
  last: Date;
  onDay: (day: Date) => void;
}) {
  const boardStart = startOfWeek(monthStart(day));
  const from = boardStart.getTime();
  const board = useFetched(
    (signal) =>
      fetchCalendar({ start_ms: from, end_ms: addDays(boardStart, BOARD_DAYS).getTime() }, signal),
    "We couldn't load the calendar. Try again.",
    String(from),
  );
  return (
    <div className={styles.calendar}>
      <Countdown today={today} market={market} onDay={onDay} />
      <FetchedView state={board.state} {...CALENDAR_WAIT} onRetry={board.reload}>
        {(page) => (
          <>
            {page.partial ? (
              <div className={styles.partial}>
                <Badge tone="warning">Some dates missing</Badge>
              </div>
            ) : null}
            <div className={styles.body} data-pending={board.pending || undefined}>
              <MonthBoard
                start={boardStart}
                day={day}
                today={today}
                first={first}
                last={last}
                events={moving(page.events, market)}
                onDay={onDay}
              />
              <DaySheet
                day={day}
                today={today}
                // A day in another month waits for that month's events.
                events={
                  day.getTime() >= page.start_ms && addDays(day, 1).getTime() <= page.end_ms
                    ? moving(page.events, market)
                    : null
                }
                onDay={onDay}
              />
            </div>
          </>
        )}
      </FetchedView>
    </div>
  );
}

/** The next few high importance events, each counting down to the minute. */
function Countdown({
  today,
  market,
  onDay,
}: {
  today: Date;
  market: InstrumentId | null;
  onDay: (day: Date) => void;
}) {
  const now = useNow();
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
      ? moving(upcoming.state.data.events, market)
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
                aria-label={`${eventLabel(event)}, in ${timeLeft(event.at_ms, now)}, ${longDayName(new Date(event.at_ms))} at ${eventTime(event)}. Show the day.`}
                onClick={() => onDay(startOfDay(new Date(event.at_ms)))}
              >
                <span className={styles.tileKind}>
                  <span className={styles.tileDot} aria-hidden="true" />
                  {eventLabel(event)}
                </span>
                <span className={styles.tileLeft}>{timeLeft(event.at_ms, now)}</span>
                <span className={styles.tileWhen}>
                  {shortDate(event.at_ms)}, {eventTime(event)}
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

/** The events that usually move `market`, or every event. */
export const moving = (events: readonly CalendarEvent[], market: InstrumentId | null) =>
  market ? events.filter((event) => event.markets.includes(market)) : events;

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
  /** `next`, held to the days that can be picked. */
  const within = (next: Date) => new Date(clamp(next.getTime(), first.getTime(), last.getTime()));
  const shiftMonth = (by: number) => onDay(within(addMonths(day, by)));
  const before = addDays(monthStart(day), -1) < first;
  const after = monthStart(addMonths(day, 1)) > last;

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
    const next = within(addDays(day, step));
    if (sameDay(next, day)) return;
    moved.current = true;
    onDay(next);
  };

  return (
    <section className={styles.board} aria-label={monthTitle(day)}>
      <header className={styles.boardHead}>
        <h2 className={styles.boardTitle}>{monthTitle(day)}</h2>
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
        {WEEKDAY_NAMES.map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      <div ref={grid} className={styles.cells} onKeyDown={onKeyDown}>
        {cells.map((cell) => {
          const own = days.get(cell.getTime()) ?? [];
          const chosen = sameDay(cell, day);
          const major = own.some((event) => event.importance === "high");
          const chips = own.length > CHIPS ? CHIPS - 1 : CHIPS;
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
              aria-label={`${longDayName(cell)}${own.length ? `: ${own.map((event) => eventLabel(event)).join(", ")}` : ", nothing scheduled"}`}
              onClick={() => onDay(cell)}
            >
              <span className={styles.date}>{cell.getDate()}</span>
              {own.length ? (
                <span className={styles.chips} aria-hidden="true">
                  {own.slice(0, chips).map((event) => (
                    <span
                      key={event.id}
                      className={styles.chip}
                      data-kind={event.kind}
                      data-importance={event.importance}
                    >
                      {eventShortLabel(event)}
                    </span>
                  ))}
                  {own.length > chips ? (
                    <span className={styles.chipMore}>+{own.length - chips}</span>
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
  /** Null while the events loaded do not cover the day. */
  events: readonly CalendarEvent[] | null;
  onDay: (day: Date) => void;
}) {
  const now = useNow();
  const start = day.getTime();
  const end = addDays(day, 1).getTime();
  const own = events?.filter((event) => event.at_ms >= start && event.at_ms < end) ?? [];
  const next = events?.find((event) => event.at_ms >= end);
  const distance = relativeTime(start, today.getTime());
  const when =
    nearDayName(day, today) ?? `${distance.slice(0, 1).toUpperCase()}${distance.slice(1)}`;
  return (
    <section className={styles.sheet} aria-label={longDayName(day)}>
      <header className={styles.sheetHead}>
        <h2 className={styles.sheetTitle}>{longDayName(day)}</h2>
        <span className={styles.sheetWhen}>{when}</span>
      </header>
      {events === null ? (
        <LoadingSample label="Loading the day" sample={<QuietSample />} />
      ) : own.length ? (
        <ol key={start} className={styles.rail}>
          {own.map((event) => (
            <EventItem key={event.id} event={event} now={now} />
          ))}
        </ol>
      ) : (
        <div key={start} className={styles.quiet}>
          <p className={styles.quietTitle}>Nothing scheduled</p>
          {next ? (
            <button
              type="button"
              className={styles.quietNext}
              onClick={() => onDay(startOfDay(new Date(next.at_ms)))}
            >
              Next: {eventLabel(next)}, {shortDate(next.at_ms)}
              <Icon icon={ArrowRight01Icon} size={14} />
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function QuietSample() {
  return (
    <div className={styles.quiet}>
      <p className={styles.quietTitle}>Nothing scheduled</p>
    </div>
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
      <span className={styles.itemTime}>{eventTime(event)}</span>
      <span
        className={styles.itemMark}
        role="img"
        aria-label={IMPORTANCE_LABELS[event.importance]}
      />
      <span className={styles.itemBody}>
        <span className={styles.itemTitle}>{eventLabel(event)}</span>
        <span className={styles.itemMeta}>
          <span className={styles.itemTags}>
            {event.note ? <Badge tone="neutral">{NOTE_LABELS[event.note]}</Badge> : null}
            {event.tentative ? <Badge tone="info">Expected</Badge> : null}
            <span className={styles.itemImportance}>{IMPORTANCE_LABELS[event.importance]}</span>
          </span>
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
          <span className={styles.boardSteps}>
            <span className={styles.step} skullet-block="" />
            <span className={styles.step} skullet-block="" />
          </span>
        </div>
        <div className={styles.weekdays}>
          {Array.from({ length: 7 }, (_, index) => (
            <span key={index}>Day</span>
          ))}
        </div>
        <div className={styles.cells}>
          {Array.from({ length: BOARD_DAYS }, (_, index) => (
            <span key={index} className={styles.cell}>
              <span className={styles.date}>Day</span>
            </span>
          ))}
        </div>
      </div>
      <div className={styles.sheet}>
        <div className={styles.sheetHead}>
          <span className={styles.sheetTitle}>Some day</span>
          <span className={styles.sheetWhen}>When</span>
        </div>
        {/* Most days have nothing on them. */}
        <div className={styles.quiet}>
          <span className={styles.quietTitle}>Nothing scheduled</span>
          <span className={styles.quietNext}>Next: a scheduled event</span>
        </div>
      </div>
    </div>
  );
}
