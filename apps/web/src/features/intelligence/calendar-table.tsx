"use client";

import type { CalendarEvent } from "@dexera/api-client";
import { Calendar03Icon } from "@hugeicons/core-free-icons";
import { Fragment, useMemo } from "react";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { formatTime, sameDay } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import styles from "./calendar.module.css";
import {
  countryName,
  eventCount,
  eventRegion,
  eventsByDay,
  formatPeriod,
  isCrypto,
  NO_FIGURE,
  printText,
} from "./calendar-model";
import { EventTags, ImpactBars, MovesMarkets } from "./calendar-parts";
import { eventLabel, eventTime, IMPORTANCE_LABELS } from "./context-labels";
import { CountryFlag } from "./country-flag";
import { longDayName, nearDayName } from "./day";

/** Logos a row's "Moves" pill shows before it counts the rest. */
const ROW_MARKETS = 3;

/** The column titles, drawn by the table and its skeleton alike. */
function TableHead() {
  return (
    <div className={styles.tableHead} aria-hidden="true">
      <span>Time</span>
      <span>Currency</span>
      <span>Impact</span>
      <span>Event</span>
      <span className={styles.numHead}>Actual</span>
      <span className={styles.numHead}>Forecast</span>
      <span className={styles.numHead}>Previous</span>
    </div>
  );
}

/** Investing.com-style economic calendar table grouped by day with Actual / Forecast / Previous,
 *  a live local-time line on Today, and click-to-inspect event details. */
export function CalendarTable({
  events,
  today,
  pending,
  filtered,
  onSelect,
  onReset,
}: {
  events: readonly CalendarEvent[];
  today: Date;
  pending: boolean;
  /** The filters narrow the calendar, so an empty table offers to reset them. */
  filtered: boolean;
  onSelect: (event: CalendarEvent) => void;
  onReset: () => void;
}) {
  const now = useNow();
  const groups = useMemo(() => [...eventsByDay(events)].sort(([a], [b]) => a - b), [events]);

  if (groups.length === 0) {
    return (
      <div className={styles.tableEmpty}>
        <EmptyState
          icon={<Icon icon={Calendar03Icon} size={22} />}
          title="No matching events"
          description={
            filtered
              ? "No scheduled releases match the current filters in this range."
              : "Nothing is scheduled in this range."
          }
          action={
            filtered ? (
              <Button variant="secondary" size="sm" onClick={onReset}>
                Reset filters
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <div
      className={styles.tableWrap}
      role="region"
      aria-label="Economic calendar"
      data-pending={pending || undefined}
    >
      <TableHead />

      {groups.map(([key, dayEvents]) => {
        const day = new Date(key);
        const isToday = sameDay(day, today);
        const near = nearDayName(day, today);
        const firstUpcoming = isToday ? dayEvents.findIndex((event) => event.at_ms >= now) : -1;
        const markerAtEnd = isToday && firstUpcoming === -1;

        return (
          <section key={key} className={styles.dayGroup} aria-label={longDayName(day)}>
            <header className={styles.dayGroupHead}>
              <h2 className={styles.dayGroupTitle}>
                <span>{longDayName(day)}</span>
                {near ? <span className={styles.dayGroupNear}>{near}</span> : null}
              </h2>
              <span className={styles.dayGroupCount}>{eventCount(dayEvents.length)}</span>
            </header>

            <ul className={styles.eventList}>
              {dayEvents.map((event, index) => (
                <Fragment key={event.id}>
                  {index === firstUpcoming ? <TimeMarker now={now} /> : null}
                  <CalendarTableRow event={event} now={now} onSelect={onSelect} />
                </Fragment>
              ))}
              {markerAtEnd ? <TimeMarker now={now} atEnd /> : null}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function TimeMarker({ now, atEnd = false }: { now: number; atEnd?: boolean }) {
  return (
    <li className={styles.timeMarker} data-end={atEnd || undefined} aria-hidden="true">
      <span className={styles.timeMarkerBadge}>{formatTime(now)}</span>
      <span className={styles.timeMarkerRule} />
    </li>
  );
}

/** One figure of a row: muted when missing, and explained by a tooltip when `tip` is given. */
function Figure({
  text,
  tip,
  lead = false,
  surprise,
  revised = false,
}: {
  text: string;
  tip?: string | null;
  /** The actual, drawn stronger and colored by its surprise. */
  lead?: boolean;
  surprise?: string;
  /** The previous figure was revised: a dot marks it. */
  revised?: boolean;
}) {
  const value = (
    <span
      className={lead ? styles.actualVal : styles.numVal}
      data-empty={text === NO_FIGURE || undefined}
      data-surprise={surprise}
      aria-label={tip ? `${text}, ${tip}` : undefined}
    >
      {text}
      {revised ? <span className={styles.revisedDot} aria-hidden="true" /> : null}
    </span>
  );
  return tip ? (
    <Tooltip content={tip} appearance="compact">
      {value}
    </Tooltip>
  ) : (
    value
  );
}

/** What the time column says: a tentative date, an all-day release, or the time. */
function timeLabel(event: CalendarEvent): string {
  if (event.tentative) return "Tentative";
  if (event.approximate_time && event.economic) return "All day";
  return eventTime(event);
}

function CalendarTableRow({
  event,
  now,
  onSelect,
}: {
  event: CalendarEvent;
  now: number;
  onSelect: (event: CalendarEvent) => void;
}) {
  const econ = event.economic;
  const region = eventRegion(event);
  const period = econ ? formatPeriod(econ.period_ms) : null;
  const figures = econ ? printText(econ, econ) : null;

  return (
    <li className={styles.rowItem}>
      <button
        type="button"
        className={styles.row}
        data-kind={event.kind}
        data-importance={event.importance}
        data-past={event.at_ms < now || undefined}
        onClick={() => onSelect(event)}
      >
        <span className={styles.colTime}>
          <span>{timeLabel(event)}</span>
        </span>

        <span className={styles.colCurrency} title={countryName(region.country)}>
          <CountryFlag country={region.country} />
          <span className={styles.currencyBadge} data-crypto={isCrypto(region) || undefined}>
            {region.currency}
          </span>
        </span>

        <span className={styles.colImpact}>
          <ImpactBars importance={event.importance} label={IMPORTANCE_LABELS[event.importance]} />
        </span>

        <span className={styles.colEvent}>
          <span className={styles.eventTitleLine}>
            <span className={styles.eventTitle}>{eventLabel(event)}</span>
            {period ? <span className={styles.eventPeriod}>{period}</span> : null}
            <EventTags event={event} />
          </span>
          {event.markets.length > 0 && event.importance === "high" ? (
            <MovesMarkets
              markets={event.markets}
              limit={ROW_MARKETS}
              className={styles.rowMarkets}
            />
          ) : null}
        </span>

        <span className={styles.colNum} data-label="Actual">
          <Figure
            lead
            text={figures?.actual ?? NO_FIGURE}
            tip={figures?.surprise}
            surprise={econ?.surprise ?? undefined}
          />
        </span>

        <span className={styles.colNum} data-label="Forecast">
          <Figure text={figures?.forecast ?? NO_FIGURE} />
        </span>

        <span className={styles.colNum} data-label="Previous">
          <Figure
            text={figures?.previous ?? NO_FIGURE}
            tip={figures?.unrevised ? `Revised from ${figures.unrevised}` : null}
            revised={figures?.unrevised != null}
          />
        </span>
      </button>
    </li>
  );
}

/** Rows the table's skeleton draws: most days list a handful, so this fills the first screen. */
const SAMPLE_ROWS = 6;

/** Fixed filler with the table's own classes, so rows replace it in place. Words, not digits. */
export function TableSample() {
  return (
    <div className={styles.tableWrap}>
      <TableHead />
      <div className={styles.dayGroup}>
        <div className={styles.dayGroupHead}>
          <span className={styles.dayGroupTitle}>Some day of the week</span>
          <span className={styles.dayGroupCount}>Events</span>
        </div>
        <ul className={styles.eventList}>
          {Array.from({ length: SAMPLE_ROWS }, (_, index) => (
            <li key={index} className={styles.rowItem}>
              <span className={styles.row}>
                <span className={styles.colTime}>Time</span>
                <span className={styles.colCurrency}>
                  <span className={styles.flagFrame} skullet-block="" />
                  <span className={styles.currencyBadge}>Code</span>
                </span>
                <span className={styles.colImpact}>
                  <span className={styles.impactBars} skullet-block="" />
                </span>
                <span className={styles.colEvent}>
                  <span className={styles.eventTitleLine}>
                    <span className={styles.eventTitle}>
                      {index % 2 ? "A scheduled release" : "An economic release of this length"}
                    </span>
                  </span>
                </span>
                <span className={styles.colNum} data-label="Actual">
                  <span className={styles.actualVal}>Value</span>
                </span>
                <span className={styles.colNum} data-label="Forecast">
                  <span className={styles.numVal}>Value</span>
                </span>
                <span className={styles.colNum} data-label="Previous">
                  <span className={styles.numVal}>Value</span>
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
