"use client";

import type { InstrumentId, MarketStats } from "@dexera/api-client";
import { useMemo } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Loading } from "@/components/loading/loading";
import { DAY_MS } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchSeasonality } from "./api";
import styles from "./context.module.css";
import { type Bar, PercentileTrack, SignedBars, YearPath } from "./context-charts";
import { ContextEmpty } from "./context-empty";
import {
  MONTH_NAMES,
  ordinal,
  REGIME_LABELS,
  signedPct,
  signOf,
  WEEKDAY_NAMES,
} from "./context-labels";
import { hourExtremes, STATS_STALE_MS, typicalAt, yearsUp } from "./context-model";
import { MarketPicker } from "./filters";
import { symbolOf } from "./labels";

const dayAndMonth = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** The day shown, as the statistics count it: its month, weekday from Monday and week of the
 *  year. */
function seasonOf(day: Date) {
  const start = Date.UTC(day.getFullYear(), 0, 1);
  const at = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  return {
    year: day.getFullYear(),
    month: day.getMonth(),
    weekday: (day.getDay() + 6) % 7,
    week: Math.floor((at - start) / (7 * DAY_MS)),
  };
}

/** The last day a past week's year figure runs through: the end of its week, of the year, or
 *  the day the statistics were computed, whichever comes first. */
function throughDay(season: ReturnType<typeof seasonOf>, computedAt: number) {
  const weekEnd = new Date(season.year, 0, 1 + season.week * 7 + 6);
  const yearEnd = new Date(season.year, 11, 31);
  const at = new Date(computedAt);
  const computed = new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  return new Date(Math.min(weekEnd.getTime(), yearEnd.getTime(), computed.getTime()));
}

/** Seasonality: how one market has done in the month, on the weekday and at the hours of the day
 *  shown, its typical year against this one, and its volatility and range now. */
export function SeasonalityPanel({
  market,
  onMarket,
  day,
  isToday,
}: {
  market: InstrumentId;
  onMarket: (market: InstrumentId) => void;
  day: Date;
  isToday: boolean;
}) {
  const stats = useFetched(
    (signal) => fetchSeasonality(market, signal),
    "We couldn't load this market's seasonality. Try again.",
    market,
  );
  return (
    <>
      <div className={styles.toolbar}>
        <MarketPicker value={market} onChange={onMarket} />
        {stats.state.kind === "ready" && stats.state.data ? (
          <Badges stats={stats.state.data} />
        ) : null}
      </div>
      <FetchedView
        state={stats.state}
        label="Loading seasonality"
        sample={<SeasonsSample />}
        onRetry={stats.reload}
      >
        {(data) =>
          data ? (
            <div className={styles.pendable} data-pending={stats.pending || undefined}>
              <Seasons stats={data} day={day} isToday={isToday} />
            </div>
          ) : (
            <ContextEmpty
              title="Not worked out yet"
              description={`${symbolOf(market)}'s seasons show up here soon.`}
            />
          )
        }
      </FetchedView>
    </>
  );
}

function Seasons({ stats, day, isToday }: { stats: MarketStats; day: Date; isToday: boolean }) {
  const season = seasonOf(day);
  const month = stats.months[season.month]!;
  const weekday = stats.weekdays[season.weekday]!;
  const monthName = MONTH_NAMES[season.month]!;
  const weekdayName = WEEKDAY_NAMES[season.weekday]!;
  const typical = typicalAt(stats, season.week);
  // The weeks count UTC days from 1 January, and the day picked is read as a date in that
  // calendar too (`seasonOf`), so both years are UTC calendar years.
  const sameYear = new Date(stats.computed_at_ms).getUTCFullYear() === season.year;
  const yearSoFar = isToday
    ? stats.year_to_date_pct
    : sameYear
      ? stats.this_year[season.week]
      : undefined;
  const through = throughDay(season, stats.computed_at_ms);
  const symbol = symbolOf(stats.instrument);
  return (
    <div className={styles.seasons}>
      <dl className={styles.stats}>
        <Figure
          label={`${monthName} on average`}
          value={month.samples ? signedPct(month.mean_pct) : "Not enough years"}
          note={month.samples ? yearsUp(month) : "Needs a full month"}
          direction={month.samples ? signOf(month.mean_pct) : undefined}
        />
        {isToday ? (
          <Figure
            label={`Next ${stats.ahead.weeks} weeks`}
            value={stats.ahead.years ? signedPct(stats.ahead.mean_pct) : "Not enough years"}
            note={
              stats.ahead.years
                ? yearsUp({ ups: stats.ahead.ups, samples: stats.ahead.years })
                : "Needs a past year"
            }
            direction={stats.ahead.years ? signOf(stats.ahead.mean_pct) : undefined}
          />
        ) : null}
        <Figure
          label={`${weekdayName} on average`}
          value={weekday.samples ? signedPct(weekday.mean_pct, 2) : "Not enough days"}
          note={weekday.samples ? yearsUp(weekday, "days") : "Needs more days"}
          direction={weekday.samples ? signOf(weekday.mean_pct) : undefined}
        />
        <Figure
          label={isToday ? "This year" : `Year to ${dayAndMonth.format(through)}`}
          value={yearSoFar == null ? "No price yet" : signedPct(yearSoFar)}
          note={typical === undefined ? "No typical year yet" : `Typical ${signedPct(typical)}`}
          direction={signOf(yearSoFar)}
        />
      </dl>

      <YearChart stats={stats} week={sameYear ? season.week : stats.this_week} />

      <div className={styles.grid2}>
        <section className={styles.card} aria-label="By month">
          <h3 className={styles.chartTitle}>By month</h3>
          <SignedBars
            label={`${symbol} average return by month`}
            bars={stats.months.map(
              (stat, index): Bar => ({
                key: String(index),
                label: MONTH_NAMES[index]!.slice(0, 1),
                value: stat.samples ? stat.mean_pct : 0,
                current: index === season.month,
                readout: periodReadout(MONTH_NAMES[index]!, stat),
                description: periodText(MONTH_NAMES[index]!, stat),
              }),
            )}
            idle={periodReadout(monthName, month)}
          />
        </section>
        <section className={styles.card} aria-label="By weekday">
          <h3 className={styles.chartTitle}>By weekday</h3>
          <SignedBars
            label={`${symbol} average return by weekday`}
            bars={stats.weekdays.map(
              (stat, index): Bar => ({
                key: String(index),
                label: WEEKDAY_NAMES[index]!,
                value: stat.samples ? stat.mean_pct : 0,
                current: index === season.weekday,
                readout: periodReadout(WEEKDAY_NAMES[index]!, stat, "days", 2),
                description: periodText(WEEKDAY_NAMES[index]!, stat, "days", 2),
              }),
            )}
            idle={periodReadout(weekdayName, weekday, "days", 2)}
          />
        </section>
      </div>

      <section className={styles.card} aria-label="By hour">
        <h3 className={styles.chartTitle}>By hour, UTC</h3>
        <HourBars stats={stats} />
      </section>

      <div className={styles.grid2}>
        <VolatilityCard stats={stats} />
        <RangeCard stats={stats} />
      </div>
    </div>
  );
}

/** How restless the market is now, and whether its figures are behind. */
function Badges({ stats }: { stats: MarketStats }) {
  const stale = Date.now() - stats.computed_at_ms > STATS_STALE_MS;
  return (
    <span className={styles.badges}>
      {stats.volatility ? (
        <Badge tone={stats.volatility.regime === "normal" ? "neutral" : "warning"}>
          {REGIME_LABELS[stats.volatility.regime]} volatility
        </Badge>
      ) : null}
      {stale ? <Badge tone="danger">Out of date</Badge> : null}
    </span>
  );
}

function Figure({
  label,
  value,
  note,
  direction,
}: {
  label: string;
  value: string;
  note: string;
  direction?: "up" | "down" | undefined;
}) {
  return (
    <div className={styles.stat}>
      <dt className={styles.statLabel}>{label}</dt>
      <dd className={styles.statValue} data-direction={direction}>
        {value}
      </dd>
      <dd className={styles.statNote}>{note}</dd>
    </div>
  );
}

type Period = { mean_pct: number; median_pct: number; ups: number; samples: number };

function periodText(name: string, stat: Period, unit = "years", digits = 1) {
  if (!stat.samples) return `${name}: not enough history`;
  return `${name}: ${signedPct(stat.mean_pct, digits)} on average, ${yearsUp(stat, unit).toLowerCase()}`;
}

function periodReadout(name: string, stat: Period, unit = "years", digits = 1) {
  if (!stat.samples)
    return (
      <>
        <span>{name}</span>
        <span>Not enough history</span>
      </>
    );
  return (
    <>
      <span>{name}</span>
      <span data-direction={signOf(stat.mean_pct)}>{signedPct(stat.mean_pct, digits)} average</span>
      <span>{yearsUp(stat, unit)}</span>
    </>
  );
}

/** The typical year, week by week, against this year so far, the day shown marked. */
function YearChart({ stats, week }: { stats: MarketStats; week: number }) {
  const typical = useMemo(() => {
    const weeks: (number | undefined)[] = Array.from({ length: 53 }, () => undefined);
    for (const point of stats.curve) if (point.samples) weeks[point.week] = point.mean_pct;
    return weeks;
  }, [stats]);
  return (
    <section className={styles.card} aria-label="Typical year">
      <div className={styles.cardHead}>
        <h3 className={styles.chartTitle}>Typical year against this one</h3>
        <span className={styles.legend} aria-hidden="true">
          <span className={styles.key} data-series="typical">
            Typical year
          </span>
          <span className={styles.key} data-series="year">
            This year
          </span>
        </span>
      </div>
      <YearPath
        typical={typical}
        year={stats.this_year}
        week={week}
        label={`${symbolOf(stats.instrument)}: the typical year from ${stats.years} years against this year so far`}
        weekName={weekName}
        format={(value) => signedPct(value)}
      />
      <span className={styles.months} aria-hidden="true">
        {MONTH_NAMES.map((month) => (
          <span key={month}>{month}</span>
        ))}
      </span>
    </section>
  );
}

/** "Week 49, early Dec". */
function weekName(week: number) {
  const day = new Date(Date.UTC(2026, 0, 1 + week * 7));
  return `Week ${week + 1}, ${MONTH_NAMES[day.getUTCMonth()]} ${day.getUTCDate()}`;
}

/** How big each UTC hour's move is on average, colored by which way it has leaned. */
function HourBars({ stats }: { stats: MarketStats }) {
  const { busiest, calmest } = hourExtremes(stats);
  const hour = (index: number) => `${String(index).padStart(2, "0")}:00`;
  return (
    <SignedBars
      dense
      label={`${symbolOf(stats.instrument)} average move by UTC hour`}
      bars={stats.hours.map(
        (stat, index): Bar => ({
          key: String(index),
          label: index % 6 === 0 ? hour(index) : "",
          // The size of the move, on the side it has leaned.
          value: stat.samples ? (stat.mean_pct >= 0 ? 1 : -1) * stat.mean_abs_pct : 0,
          readout: (
            <>
              <span>{hour(index)} UTC</span>
              <span>{stat.mean_abs_pct.toFixed(2)}% average move</span>
              <span data-direction={signOf(stat.mean_pct)}>{signedPct(stat.mean_pct, 3)} lean</span>
            </>
          ),
          description: `${hour(index)} UTC: ${stat.mean_abs_pct.toFixed(2)}% average move, leaning ${signedPct(stat.mean_pct, 3)}`,
        }),
      )}
      idle={
        busiest && calmest ? (
          <span>
            Busiest at {hour(busiest.index)}, calmest at {hour(calmest.index)}.
          </span>
        ) : (
          <span>Not enough hours yet.</span>
        )
      }
    />
  );
}

function VolatilityCard({ stats }: { stats: MarketStats }) {
  const volatility = stats.volatility;
  return (
    <section className={styles.card} aria-label="Volatility">
      <h3 className={styles.chartTitle}>30 day volatility</h3>
      {volatility ? (
        <>
          <p className={styles.cardValue}>{volatility.d30_pct.toFixed(0)}%</p>
          <p className={styles.statNote}>{ordinal(volatility.percentile)} percentile of the year</p>
          <PercentileTrack
            value={volatility.percentile}
            label={`${ordinal(volatility.percentile)} percentile of the year`}
          />
          <dl className={styles.pairs}>
            <div>
              <dt>7 days</dt>
              <dd>{volatility.d7_pct.toFixed(0)}%</dd>
            </div>
            <div>
              <dt>90 days</dt>
              <dd>{volatility.d90_pct.toFixed(0)}%</dd>
            </div>
          </dl>
        </>
      ) : (
        <p className={styles.statNote}>Needs more daily prices.</p>
      )}
    </section>
  );
}

function RangeCard({ stats }: { stats: MarketStats }) {
  const range = stats.range;
  const price = (value: number) => value.toLocaleString(undefined, { maximumSignificantDigits: 6 });
  const at = range
    ? Math.min(
        100,
        Math.max(
          0,
          ((stats.last_close - range.low_52w) / Math.max(1e-12, range.high_52w - range.low_52w)) *
            100,
        ),
      )
    : 0;
  return (
    <section className={styles.card} aria-label="Year's range">
      <h3 className={styles.chartTitle}>Year&apos;s range</h3>
      {range ? (
        <>
          <p className={styles.cardValue}>{signedPct(range.from_high_pct)}</p>
          <p className={styles.statNote}>From the high</p>
          <span
            className={styles.range}
            role="img"
            aria-label={`At ${at.toFixed(0)}% of the way from the year's low to its high`}
            style={{ "--at": `${at}%` } as React.CSSProperties}
          >
            <span className={styles.rangeMark} />
          </span>
          <dl className={styles.pairs}>
            <div>
              <dt>Low</dt>
              <dd>{price(range.low_52w)}</dd>
            </div>
            <div>
              <dt>High</dt>
              <dd>{price(range.high_52w)}</dd>
            </div>
          </dl>
        </>
      ) : (
        <p className={styles.statNote}>Needs a year of daily prices.</p>
      )}
    </section>
  );
}

/** Fixed filler for the skeleton, built from the charts' own classes so each card is as tall as
 *  the one that replaces it. */
function SeasonsSample() {
  return (
    <div className={styles.seasons}>
      <div className={styles.stats}>
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className={styles.stat}>
            <span className={styles.statLabel}>Figure</span>
            <span className={styles.statValue}>Value</span>
            <span className={styles.statNote}>Up in some years</span>
          </div>
        ))}
      </div>
      <div className={styles.card}>
        <div className={styles.cardHead}>
          <span className={styles.chartTitle}>Typical year against this one</span>
          <span className={styles.legend}>
            <span className={styles.key}>Typical year</span>
            <span className={styles.key}>This year</span>
          </span>
        </div>
        <div className={styles.year}>
          <div className={styles.yearPlot}>
            <span className={styles.yearSvg} skullet-block="" />
          </div>
          <span className={styles.barReadout}>Week</span>
        </div>
        <span className={styles.months}>
          {MONTH_NAMES.map((month) => (
            <span key={month}>Mon</span>
          ))}
        </span>
      </div>
      <div className={styles.grid2}>
        <BarsSample title="By month" />
        <BarsSample title="By weekday" />
      </div>
      <BarsSample title="By hour, UTC" dense />
      <div className={styles.grid2}>
        <FigureCardSample title="30 day volatility" bar={styles.track} />
        <FigureCardSample title="Year's range" bar={styles.range} />
      </div>
    </div>
  );
}

function BarsSample({ title, dense }: { title: string; dense?: boolean }) {
  return (
    <div className={styles.card}>
      <span className={styles.chartTitle}>{title}</span>
      <div className={styles.bars} data-dense={dense || undefined}>
        <div className={styles.barItem}>
          <span className={styles.barTrack} skullet-block="" />
          <span className={styles.barLabel}>Label</span>
        </div>
        <span className={styles.barReadout}>Readout</span>
      </div>
    </div>
  );
}

function FigureCardSample({ title, bar }: { title: string; bar: string | undefined }) {
  return (
    <div className={styles.card}>
      <span className={styles.chartTitle}>{title}</span>
      <p className={styles.cardValue}>Value</p>
      <p className={styles.statNote}>A short note</p>
      <span className={bar} skullet-block="" />
      <dl className={styles.pairs}>
        <div>
          <dt>Label</dt>
          <dd>Value</dd>
        </div>
        <div>
          <dt>Label</dt>
          <dd>Value</dd>
        </div>
      </dl>
    </div>
  );
}

/** The tab before the reader's day is known. */
export function SeasonalityWaiting() {
  return (
    <Loading loading label="Loading seasonality" sample={<SeasonsSample />} fill={false}>
      {() => null}
    </Loading>
  );
}
