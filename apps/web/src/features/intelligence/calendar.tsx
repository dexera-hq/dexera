"use client";

import type { CalendarEvent, CalendarPage } from "@dexera/api-client";
import { Badge } from "@/components/arc/badge/badge";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { CALENDAR_SPANS, type CalendarSpan } from "@/lib/intelligence-view";
import { DAY_MS, formatTime, relativeTime, sameDay, startOfDay } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchCalendar } from "./api";
import styles from "./context.module.css";
import { ContextEmpty } from "./context-empty";
import { EVENT_LABELS, IMPORTANCE_LABELS, NOTE_LABELS } from "./context-labels";
import { longDayName } from "./day";
import { symbolOf } from "./labels";

const SPAN_OPTIONS = CALENDAR_SPANS.map((days) => ({ value: days, label: `${days} days` }));

/** How many markets a row shows before it counts the rest. */
const SHOWN_MARKETS = 4;

/** Calendar: the scheduled events that tend to move the markets, from now on. */
export function CalendarPanel({
  span,
  onSpan,
}: {
  span: CalendarSpan;
  onSpan: (span: CalendarSpan) => void;
}) {
  return (
    <>
      <div className={styles.toolbar}>
        <p className={styles.lede}>Scheduled events that tend to move the markets, in your time.</p>
        <SegmentedControl
          label="How far ahead"
          options={SPAN_OPTIONS}
          value={span}
          onValueChange={(value) => {
            const next = CALENDAR_SPANS.find((known) => known === value);
            if (next) onSpan(next);
          }}
        />
      </div>
      <Agenda key={span} days={Number(span)} />
    </>
  );
}

function Agenda({ days }: { days: number }) {
  const calendar = useFetched((signal) => {
    // From the start of today, so the day's earlier events stay on it.
    const start = startOfDay(new Date()).getTime();
    return fetchCalendar({ start_ms: start, end_ms: start + days * DAY_MS }, signal);
  }, "We couldn't load the calendar. Try again.");
  return (
    <FetchedView
      state={calendar.state}
      label="Loading the calendar"
      sample={<AgendaSample />}
      onRetry={calendar.reload}
    >
      {(page) => <Events page={page} />}
    </FetchedView>
  );
}

function Events({ page }: { page: CalendarPage }) {
  const now = Date.now();
  if (page.events.length === 0)
    return (
      <ContextEmpty
        title="Nothing scheduled"
        description="No event that moves the markets is due in this span."
      />
    );
  const next = page.events.find((event) => event.at_ms >= now && event.importance === "high");
  const days = groupByDay(page.events);
  const today = new Date(now);
  return (
    <div className={styles.agenda}>
      {next ? (
        <section className={styles.nextUp} aria-label="Next major event">
          <p className={styles.statLabel}>Next major event</p>
          <p className={styles.nextTitle}>{EVENT_LABELS[next.kind]}</p>
          <p className={styles.nextWhen}>
            {relativeTime(next.at_ms, now)}, {longDayName(new Date(next.at_ms))} at{" "}
            {formatTime(next.at_ms)}
          </p>
        </section>
      ) : null}
      {days.map(({ day, events }) => (
        <section key={day.getTime()} className={styles.agendaDay} aria-label={longDayName(day)}>
          <h2 className={styles.agendaDate}>
            {sameDay(day, today)
              ? "Today"
              : sameDay(day, today.getTime() + DAY_MS)
                ? "Tomorrow"
                : longDayName(day)}
          </h2>
          <ul className={styles.agendaList}>
            {events.map((event) => (
              <EventRow key={event.id} event={event} past={event.at_ms < now} />
            ))}
          </ul>
        </section>
      ))}
      {page.end_ms > page.published_until_ms ? (
        <p className={styles.detailNote}>
          Dates after {longDayName(new Date(page.published_until_ms))} follow the usual schedule and
          may still move.
        </p>
      ) : null}
    </div>
  );
}

function EventRow({ event, past }: { event: CalendarEvent; past: boolean }) {
  const shown = event.markets.slice(0, SHOWN_MARKETS);
  const more = event.markets.length - shown.length;
  return (
    <li className={styles.event} data-past={past || undefined}>
      <span className={styles.eventTime}>{formatTime(event.at_ms)}</span>
      <span
        className={styles.importance}
        data-importance={event.importance}
        role="img"
        aria-label={IMPORTANCE_LABELS[event.importance]}
      >
        <span />
        <span />
        <span />
      </span>
      <span className={styles.eventName}>
        <span className={styles.eventTitle}>{EVENT_LABELS[event.kind]}</span>
        {event.note ? <Badge tone="neutral">{NOTE_LABELS[event.note]}</Badge> : null}
        {event.tentative ? <Badge tone="info">Expected</Badge> : null}
      </span>
      <span
        className={styles.eventMarkets}
        aria-label={`Usually moves ${event.markets.map(symbolOf).join(", ")}`}
      >
        {shown.map((market) => (
          <MarketLogo key={market} market={market} size={20} />
        ))}
        {more > 0 ? <span className={styles.eventMore}>+{more}</span> : null}
      </span>
    </li>
  );
}

/** Events by the viewer's day, in time order. */
function groupByDay(events: CalendarEvent[]) {
  const days: { day: Date; events: CalendarEvent[] }[] = [];
  for (const event of events) {
    const day = startOfDay(new Date(event.at_ms));
    const last = days[days.length - 1];
    if (last && last.day.getTime() === day.getTime()) last.events.push(event);
    else days.push({ day, events: [event] });
  }
  return days;
}

function AgendaSample() {
  return (
    <div className={styles.agenda}>
      {Array.from({ length: 3 }, (_, day) => (
        <section key={day} className={styles.agendaDay}>
          <span className={styles.agendaDate}>Some day</span>
          <ul className={styles.agendaList}>
            {Array.from({ length: 2 }, (_, row) => (
              <li key={row} className={styles.event}>
                <span className={styles.eventTime}>00:00</span>
                <span className={styles.importance} />
                <span className={styles.eventName}>
                  <span className={styles.eventTitle}>A scheduled event</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
