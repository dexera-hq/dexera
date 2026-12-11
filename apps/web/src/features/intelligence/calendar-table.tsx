"use client";

import type { CalendarEvent } from "@dexera/api-client";
import { Calendar03Icon } from "@hugeicons/core-free-icons";
import { Fragment, useMemo } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { formatTime, sameDay, startOfDay } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import styles from "./calendar.module.css";
import { ImpactBars } from "./calendar-filters";
import {
  countryName,
  eventRegion,
  formatEconomicValue,
  formatPeriod,
  formatSurprise,
} from "./calendar-model";
import { eventLabel, eventTime, IMPORTANCE_LABELS, NOTE_LABELS } from "./context-labels";
import { CountryFlag } from "./country-flag";
import { longDayName, nearDayName } from "./day";
import { symbolOf } from "./labels";

type DayGroup = {
  day: Date;
  key: number;
  events: CalendarEvent[];
};

function groupByDay(events: readonly CalendarEvent[]): DayGroup[] {
  const map = new Map<number, DayGroup>();
  for (const event of events) {
    const day = startOfDay(new Date(event.at_ms));
    const key = day.getTime();
    let group = map.get(key);
    if (!group) {
      group = { day, key, events: [] };
      map.set(key, group);
    }
    group.events.push(event);
  }
  return [...map.values()].sort((a, b) => a.key - b.key);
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
  filtered: boolean;
  onSelect: (event: CalendarEvent) => void;
  onReset: () => void;
}) {
  const now = useNow();
  const groups = useMemo(() => groupByDay(events), [events]);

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
      <div className={styles.tableHead} aria-hidden="true">
        <span>Time</span>
        <span>Currency</span>
        <span>Impact</span>
        <span>Event</span>
        <span className={styles.numHead}>Actual</span>
        <span className={styles.numHead}>Forecast</span>
        <span className={styles.numHead}>Previous</span>
      </div>

      {groups.map((group) => {
        const isToday = sameDay(group.day, today);
        const near = nearDayName(group.day, today);
        const firstUpcoming = isToday ? group.events.findIndex((event) => event.at_ms >= now) : -1;
        const markerAtEnd = isToday && firstUpcoming === -1;

        return (
          <section key={group.key} className={styles.dayGroup} aria-label={longDayName(group.day)}>
            <header className={styles.dayGroupHead}>
              <h2 className={styles.dayGroupTitle}>
                <span>{longDayName(group.day)}</span>
                {near ? <span className={styles.dayGroupNear}>{near}</span> : null}
              </h2>
              <span className={styles.dayGroupCount}>
                {group.events.length} {group.events.length === 1 ? "event" : "events"}
              </span>
            </header>

            <ul className={styles.eventList}>
              {group.events.map((event, index) => (
                <Fragment key={event.id}>
                  {isToday && index === firstUpcoming ? <TimeMarker now={now} /> : null}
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
  const past = event.at_ms < now;
  const period = econ ? formatPeriod(econ.period_ms) : null;
  const actualText = econ
    ? formatEconomicValue(econ.actual, econ.unit, econ.multiplier, econ.digits)
    : "—";
  const forecastText = econ
    ? formatEconomicValue(econ.forecast, econ.unit, econ.multiplier, econ.digits)
    : "—";
  const displayedPrevious = econ ? (econ.revised_previous ?? econ.previous) : null;
  const previousText = econ
    ? formatEconomicValue(displayedPrevious, econ.unit, econ.multiplier, econ.digits)
    : "—";
  const unrevisedText =
    econ && econ.revised_previous != null && econ.previous != null
      ? formatEconomicValue(econ.previous, econ.unit, econ.multiplier, econ.digits)
      : null;
  const surpriseTip = econ
    ? formatSurprise(
        econ.actual,
        econ.forecast,
        econ.unit,
        econ.multiplier,
        econ.digits,
        econ.surprise,
        { sector: econ.sector, title: econ.title },
      )
    : null;
  const timeLabel = event.tentative
    ? "Tentative"
    : event.approximate_time && econ
      ? "All day"
      : eventTime(event);

  return (
    <li className={styles.rowItem}>
      <button
        type="button"
        className={styles.row}
        data-kind={event.kind}
        data-importance={event.importance}
        data-past={past || undefined}
        onClick={() => onSelect(event)}
      >
        <span className={styles.colTime}>
          <span>{timeLabel}</span>
        </span>

        <span className={styles.colCurrency} title={countryName(region.country)}>
          <CountryFlag country={region.country} />
          <span
            className={styles.currencyBadge}
            data-crypto={region.currency === "CRYPTO" || undefined}
          >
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
            {event.note ? <Badge tone="neutral">{NOTE_LABELS[event.note]}</Badge> : null}
            {event.tentative ? <Badge tone="info">Expected</Badge> : null}
          </span>
          {event.markets.length > 0 && event.importance === "high" ? (
            <Tooltip
              content={`Usually moves ${event.markets.map(symbolOf).join(", ")}`}
              appearance="compact"
            >
              <span
                className={styles.rowMarkets}
                aria-label={`Usually moves ${event.markets.map(symbolOf).join(", ")}`}
              >
                <span className={styles.rowMarketsLabel}>Moves</span>
                <span className={styles.rowMarketsIcons} aria-hidden="true">
                  {event.markets.slice(0, 3).map((market) => (
                    <MarketLogo key={market} market={market} size={20} />
                  ))}
                  {event.markets.length > 3 ? (
                    <span className={styles.rowMarketsMore}>+{event.markets.length - 3}</span>
                  ) : null}
                </span>
              </span>
            </Tooltip>
          ) : null}
        </span>

        <span className={styles.colNum} data-label="Actual">
          {surpriseTip ? (
            <Tooltip content={surpriseTip} appearance="compact">
              <span
                className={styles.actualVal}
                data-surprise={econ?.surprise ?? undefined}
                aria-label={`${actualText}, ${surpriseTip}`}
              >
                {actualText}
              </span>
            </Tooltip>
          ) : (
            <span className={styles.actualVal} data-empty={actualText === "—" || undefined}>
              {actualText}
            </span>
          )}
        </span>

        <span className={styles.colNum} data-label="Forecast">
          <span className={styles.numVal} data-empty={forecastText === "—" || undefined}>
            {forecastText}
          </span>
        </span>

        <span className={styles.colNum} data-label="Previous">
          {unrevisedText ? (
            <Tooltip content={`Revised from ${unrevisedText}`} appearance="compact">
              <span className={styles.numVal} data-revised="">
                {previousText}
                <span className={styles.revisedDot} aria-hidden="true" />
              </span>
            </Tooltip>
          ) : (
            <span className={styles.numVal} data-empty={previousText === "—" || undefined}>
              {previousText}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** Skullet skeleton matching the economic calendar table layout. */
export function TableSample() {
  return (
    <div className={styles.tableWrap}>
      <div className={styles.dayGroup}>
        <div className={styles.dayGroupHead}>
          <span className={styles.dayGroupTitle} skullet-block="">
            Friday, December 11
          </span>
          <span className={styles.dayGroupCount} skullet-block="">
            6 events
          </span>
        </div>
        <ul className={styles.eventList}>
          {Array.from({ length: 6 }, (_, index) => (
            <li key={index} className={styles.rowSample}>
              <span skullet-block="">13:30</span>
              <span skullet-block="">USD</span>
              <span skullet-block="">High</span>
              <span skullet-block="">Consumer Price Index m/m</span>
              <span skullet-block="">0.3%</span>
              <span skullet-block="">0.2%</span>
              <span skullet-block="">0.2%</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
