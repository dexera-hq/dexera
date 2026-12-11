"use client";

import type {
  CalendarEvent,
  CalendarQuery,
  EconomicSector,
  EventImportance,
  InstrumentId,
} from "@dexera/api-client";
import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Icon } from "@/components/icon/icon";
import { LoadingSample, type LoadingSampleProps } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import {
  type CalendarRange,
  type CalendarViewMode,
  DEFAULT_INTELLIGENCE_VIEW,
  MAJOR_ECONOMIES,
} from "@/lib/intelligence-view";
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
import { CalendarEventDialog } from "./calendar-detail";
import { CalendarFilters } from "./calendar-filters";
import {
  calendarSpan,
  eventMatchesSearch,
  eventRegion,
  formatEconomicValue,
  isMajorPreset,
} from "./calendar-model";
import { CalendarTable, TableSample } from "./calendar-table";
import {
  eventLabel,
  eventShortLabel,
  eventTime,
  IMPORTANCE_LABELS,
  NOTE_LABELS,
} from "./context-labels";
import { CountryFlag } from "./country-flag";
import { longDayName, monthTitle, nearDayName, shortDate, WEEKDAY_NAMES } from "./day";
import { symbolOf } from "./labels";

/** How many major events the countdown shows. */
const COUNTDOWN = 3;
/** How far ahead the countdown looks for them. */
const COUNTDOWN_DAYS = 60;
/** Chips a day on the board has room for. */
const CHIPS = 2;
/** Markets an event in the day's sheet shows before it counts the rest. */
const SHOWN_MARKETS = 5;
/** The board always shows six weeks, so its height never changes from month to month. */
const BOARD_DAYS = 42;
/** Fast refresh interval when a release is imminent or just printed. */
const HOT_REFRESH_MS = 60_000;
/** Calm refresh interval otherwise. */
const CALM_REFRESH_MS = 5 * 60_000;
/** Window around a release considered hot for fast Actual updates. */
const HOT_WINDOW_MS = 10 * 60_000;

export type CalendarPrefs = {
  view: CalendarViewMode;
  range: CalendarRange;
  countries: string[];
  importance: EventImportance[];
  sectors: EconomicSector[];
  includeCrypto: boolean;
};

/** The skeleton shown before the reader's day is known. */
export const CALENDAR_WAIT: LoadingSampleProps = {
  label: "Loading the calendar",
  sample: <TableSample />,
};

/** Economic Calendar: upcoming high-impact countdown, filter toolbar, Investing.com-style table
 *  or toggleable 6-week month board, and an event detail dialog with historical prints. */
export function CalendarPanel({
  day,
  today,
  first,
  last,
  market,
  prefs,
  onPrefs,
  onDay,
  onMarket,
  onPositioning,
}: {
  day: Date;
  /** The market followed: only the events that usually move it. */
  market: InstrumentId | null;
  today: Date;
  first: Date;
  last: Date;
  prefs: CalendarPrefs;
  onPrefs: (patch: Partial<CalendarPrefs>) => void;
  onDay: (day: Date) => void;
  onMarket: (market: InstrumentId) => void;
  onPositioning: () => void;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<CalendarEvent | null>(null);

  const boardStart = startOfWeek(monthStart(day));
  const tableSpan = useMemo(() => calendarSpan(prefs.range, day, today), [prefs.range, day, today]);
  const queryStart = prefs.view === "month" ? boardStart.getTime() : tableSpan.start.getTime();
  const queryEnd =
    prefs.view === "month" ? addDays(boardStart, BOARD_DAYS).getTime() : tableSpan.end.getTime();

  const countriesParam = prefs.countries.length ? prefs.countries.join(",") : undefined;
  const importanceParam =
    prefs.importance.length > 0 && prefs.importance.length < 3
      ? prefs.importance.join(",")
      : undefined;
  const sectorsParam = prefs.sectors.length ? prefs.sectors.join(",") : undefined;

  const queryKey = [
    queryStart,
    queryEnd,
    countriesParam ?? "*",
    importanceParam ?? "*",
    sectorsParam ?? "*",
    prefs.includeCrypto ? "1" : "0",
  ].join("|");

  const loaded = useFetched(
    (signal) => {
      const query: CalendarQuery = {
        start_ms: queryStart,
        end_ms: queryEnd,
        ...(countriesParam ? { countries: countriesParam } : {}),
        ...(importanceParam ? { importance: importanceParam } : {}),
        ...(sectorsParam ? { sectors: sectorsParam } : {}),
        include_crypto: prefs.includeCrypto,
      };
      return fetchCalendar(query, signal);
    },
    "We couldn't load the calendar. Try again.",
    queryKey,
  );

  // Refresh promptly around release times when viewing a range that includes today.
  const { reload } = loaded;
  const eventsData = loaded.state.kind === "ready" ? loaded.state.data.events : null;
  const includesToday = today.getTime() >= queryStart && today.getTime() < queryEnd;
  useEffect(() => {
    if (!includesToday) return;
    const now = Date.now();
    const hot =
      eventsData?.some(
        (event) => event.importance !== "low" && Math.abs(event.at_ms - now) <= HOT_WINDOW_MS,
      ) ?? false;
    const timer = window.setInterval(reload, hot ? HOT_REFRESH_MS : CALM_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [includesToday, eventsData, reload]);

  const knownCountries = loaded.state.kind === "ready" ? loaded.state.data.countries : [];

  const resetFilters = () => {
    setSearch("");
    onPrefs({
      countries: [...DEFAULT_INTELLIGENCE_VIEW.calendarCountries],
      importance: [...DEFAULT_INTELLIGENCE_VIEW.calendarImportance],
      sectors: [],
      includeCrypto: true,
    });
  };

  const filteredByUser =
    !isMajorPreset(prefs.countries) ||
    prefs.importance.length > 0 ||
    prefs.sectors.length > 0 ||
    !prefs.includeCrypto ||
    search.trim().length > 0;

  const waitSample = prefs.view === "month" ? <BoardSample /> : <TableSample />;

  return (
    <div className={styles.calendar}>
      <Countdown today={today} market={market} onPick={setSelected} />

      <CalendarFilters
        view={prefs.view}
        range={prefs.range}
        countries={prefs.countries}
        knownCountries={knownCountries}
        importance={prefs.importance}
        sectors={prefs.sectors}
        includeCrypto={prefs.includeCrypto}
        search={search}
        onView={(view) => onPrefs({ view })}
        onRange={(range) => onPrefs({ range })}
        onCountries={(countries) => onPrefs({ countries })}
        onImportance={(importance) => onPrefs({ importance })}
        onSectors={(sectors) => onPrefs({ sectors })}
        onIncludeCrypto={(includeCrypto) => onPrefs({ includeCrypto })}
        onSearch={setSearch}
        onReset={resetFilters}
      />

      <FetchedView
        state={loaded.state}
        label="Loading the calendar"
        sample={waitSample}
        onRetry={loaded.reload}
      >
        {(page) => {
          const scoped = moving(page.events, market);
          const visible = search.trim()
            ? scoped.filter((event) => eventMatchesSearch(event, search))
            : scoped;
          return (
            <>
              {page.partial || page.truncated ? (
                <div className={styles.partial}>
                  {page.partial ? <Badge tone="warning">Some dates missing</Badge> : null}
                  {page.truncated ? (
                    <Badge tone="neutral">Narrow filters to see all events</Badge>
                  ) : null}
                </div>
              ) : null}
              {prefs.view === "table" ? (
                <CalendarTable
                  events={visible}
                  today={today}
                  pending={loaded.pending}
                  filtered={filteredByUser}
                  onSelect={setSelected}
                  onReset={resetFilters}
                />
              ) : (
                <div className={styles.body} data-pending={loaded.pending || undefined}>
                  <MonthBoard
                    start={boardStart}
                    day={day}
                    today={today}
                    first={first}
                    last={last}
                    events={visible}
                    onDay={onDay}
                  />
                  <DaySheet
                    day={day}
                    today={today}
                    events={
                      day.getTime() >= page.start_ms && addDays(day, 1).getTime() <= page.end_ms
                        ? visible
                        : null
                    }
                    onDay={onDay}
                    onSelect={setSelected}
                  />
                </div>
              )}
            </>
          );
        }}
      </FetchedView>

      <CalendarEventDialog
        event={selected}
        onClose={() => setSelected(null)}
        onMarket={onMarket}
        onPositioning={onPositioning}
      />
    </div>
  );
}

/** The next few high-importance events across major economies and crypto, counting down live. */
function Countdown({
  today,
  market,
  onPick,
}: {
  today: Date;
  market: InstrumentId | null;
  onPick: (event: CalendarEvent) => void;
}) {
  const now = useNow();
  const upcoming = useFetched(
    (signal) =>
      fetchCalendar(
        {
          start_ms: today.getTime(),
          end_ms: addDays(today, COUNTDOWN_DAYS).getTime(),
          countries: MAJOR_ECONOMIES.join(","),
          importance: "high",
          include_crypto: true,
        },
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
        ? next.map((event) => {
            const region = eventRegion(event);
            const forecast = event.economic
              ? formatEconomicValue(
                  event.economic.forecast,
                  event.economic.unit,
                  event.economic.multiplier,
                  event.economic.digits,
                )
              : null;
            return (
              <li key={event.id}>
                <button
                  type="button"
                  className={styles.tile}
                  data-kind={event.kind}
                  aria-label={`${eventLabel(event)}, in ${timeLeft(event.at_ms, now)}, ${longDayName(new Date(event.at_ms))} at ${eventTime(event)}. Show details.`}
                  onClick={() => onPick(event)}
                >
                  <span className={styles.tileKind}>
                    <span className={styles.tileDot} aria-hidden="true" />
                    <CountryFlag country={region.country} size="sm" />
                    <span className={styles.tileCurrency}>{region.currency}</span>
                    <span className={styles.tileTitle}>{eventLabel(event)}</span>
                  </span>
                  <span className={styles.tileLeft}>{timeLeft(event.at_ms, now)}</span>
                  <span className={styles.tileWhen}>
                    {shortDate(event.at_ms)}, {eventTime(event)}
                    {forecast && forecast !== "—" ? ` · Fcst ${forecast}` : ""}
                  </span>
                </button>
              </li>
            );
          })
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

/** The month of the day shown, six weeks from its first Monday. */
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
  const within = (next: Date) => new Date(clamp(next.getTime(), first.getTime(), last.getTime()));
  const shiftMonth = (by: number) => onDay(within(addMonths(day, by)));
  const before = addDays(monthStart(day), -1) < first;
  const after = monthStart(addMonths(day, 1)) > last;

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

/** The day shown, event by event along a rail; clicking any event opens its detail dialog. */
function DaySheet({
  day,
  today,
  events,
  onDay,
  onSelect,
}: {
  day: Date;
  today: Date;
  events: readonly CalendarEvent[] | null;
  onDay: (day: Date) => void;
  onSelect: (event: CalendarEvent) => void;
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
            <EventItem key={event.id} event={event} now={now} onSelect={onSelect} />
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

function EventItem({
  event,
  now,
  onSelect,
}: {
  event: CalendarEvent;
  now: number;
  onSelect: (event: CalendarEvent) => void;
}) {
  const shown = event.markets.slice(0, SHOWN_MARKETS);
  const more = event.markets.length - shown.length;
  const past = event.at_ms < now;
  const econ = event.economic;
  const region = eventRegion(event);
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
      <button type="button" className={styles.itemButton} onClick={() => onSelect(event)}>
        <span className={styles.itemTitle}>
          <span className={styles.itemRegion}>
            <CountryFlag country={region.country} size="sm" />
            <span className={styles.itemCurrency}>{region.currency}</span>
          </span>
          {eventLabel(event)}
        </span>
        {econ && (econ.actual != null || econ.forecast != null || econ.previous != null) ? (
          <span className={styles.itemFigures}>
            <span>
              Act{" "}
              <strong data-surprise={econ.surprise ?? undefined}>
                {formatEconomicValue(econ.actual, econ.unit, econ.multiplier, econ.digits)}
              </strong>
            </span>
            <span>
              Fcst {formatEconomicValue(econ.forecast, econ.unit, econ.multiplier, econ.digits)}
            </span>
            <span>
              Prev{" "}
              {formatEconomicValue(
                econ.revised_previous ?? econ.previous,
                econ.unit,
                econ.multiplier,
                econ.digits,
              )}
            </span>
          </span>
        ) : null}
        <span className={styles.itemMeta}>
          <span className={styles.itemTags}>
            {event.note ? <Badge tone="neutral">{NOTE_LABELS[event.note]}</Badge> : null}
            {event.tentative ? <Badge tone="info">Expected</Badge> : null}
            <span className={styles.itemImportance}>{IMPORTANCE_LABELS[event.importance]}</span>
          </span>
          {shown.length > 0 ? (
            <Tooltip
              content={`Usually moves ${event.markets.map(symbolOf).join(", ")}`}
              appearance="compact"
            >
              <span
                className={styles.itemMarkets}
                aria-label={`Usually moves ${event.markets.map(symbolOf).join(", ")}`}
              >
                <span className={styles.rowMarketsLabel}>Moves</span>
                {shown.map((market) => (
                  <MarketLogo key={market} market={market} size={20} />
                ))}
                {more > 0 ? <span className={styles.itemMore}>+{more}</span> : null}
              </span>
            </Tooltip>
          ) : null}
        </span>
      </button>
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
        <div className={styles.quiet}>
          <span className={styles.quietTitle}>Nothing scheduled</span>
          <span className={styles.quietNext}>Next: a scheduled event</span>
        </div>
      </div>
    </div>
  );
}
