"use client";

import type { InstrumentId, MarketSeasonality, MarketStats, PeriodStat } from "@dexera/api-client";
import { useMemo } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { formatSignedPercent, ordinal, rangeShare } from "@/lib/market-format";
import { clockTime, DAY_MS } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchSeasonality } from "./api";
import styles from "./context.module.css";
import {
  type Bar,
  SignedBars,
  Track,
  type TrackLook,
  TrackSample,
  YearPath,
} from "./context-charts";
import { ContextEmpty } from "./context-empty";
import { REGIME_LABELS, REGIME_TONE } from "./context-labels";
import { crowdedSide, hourExtremes, typicalAt, yearsUp } from "./context-model";
import { MONTH_NAMES, utcShortDate, WEEKDAY_NAMES, weekName } from "./day";
import { sideOf, symbolOf } from "./labels";
import { Stat, Stats, StatsSample } from "./stat";

/** The day shown, as the statistics count it: its month, weekday from Monday and week of the
 *  year. */
export function seasonOf(day: Date) {
  const start = Date.UTC(day.getFullYear(), 0, 1);
  const at = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  return {
    year: day.getFullYear(),
    month: day.getMonth(),
    weekday: (day.getDay() + 6) % 7,
    week: Math.floor((at - start) / (7 * DAY_MS)),
  };
}

/** Each month's average return, the month shown picked out and read out until another is
 *  pointed at. */
export function MonthBars({ stats, month }: { stats: MarketStats; month: number }) {
  return (
    <SignedBars
      label={`${symbolOf(stats.instrument)} average return by month`}
      bars={stats.months.map(
        (stat, index): Bar => ({
          key: String(index),
          label: MONTH_NAMES[index]!.slice(0, 1),
          value: stat.samples ? stat.mean_pct : 0,
          current: index === month,
          readout: periodReadout(MONTH_NAMES[index]!, stat),
          description: periodText(MONTH_NAMES[index]!, stat),
        }),
      )}
      idle={periodReadout(MONTH_NAMES[month]!, stats.months[month]!)}
    />
  );
}

/** The last day a past week's year figure runs through, as a UTC date: the end of its week, of
 *  the year, or the day the statistics were computed, whichever comes first. */
function throughDay(season: ReturnType<typeof seasonOf>, computedAt: number) {
  const at = new Date(computedAt);
  return Math.min(
    Date.UTC(season.year, 0, 1 + season.week * 7 + 6),
    Date.UTC(season.year, 11, 31),
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()),
  );
}

/** The skeleton of the tab and its label, also shown before the reader's day is known. */
export const SEASONALITY_WAIT = { label: "Loading seasonality", sample: <SeasonsSample /> };

/** Seasonality: how one market has done in the month, on the weekday and at the hours of the day
 *  shown, its typical year against this one, and its volatility and range now. */
export function SeasonalityPanel({
  market,
  day,
  isToday,
}: {
  market: InstrumentId;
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
      {stats.state.kind === "ready" && stats.state.data ? (
        <div className={styles.toolbar}>
          <Badges read={stats.state.data} />
        </div>
      ) : null}
      <FetchedView state={stats.state} {...SEASONALITY_WAIT} onRetry={stats.reload}>
        {(data) =>
          data ? (
            <div className={styles.pendable} data-pending={stats.pending || undefined}>
              <Seasons stats={data.stats} day={day} isToday={isToday} />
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
      <Stats look="tiles">
        <Stat
          label={`${monthName} on average`}
          value={month.samples ? formatSignedPercent(month.mean_pct) : "Not enough years"}
          note={month.samples ? yearsUp(month) : "Needs a full month"}
          side={month.samples ? sideOf(month.mean_pct) : undefined}
        />
        {isToday ? (
          <Stat
            label={`Next ${stats.ahead.weeks} weeks`}
            value={
              stats.ahead.years ? formatSignedPercent(stats.ahead.mean_pct) : "Not enough years"
            }
            note={
              stats.ahead.years
                ? yearsUp({ ups: stats.ahead.ups, samples: stats.ahead.years })
                : "Needs a past year"
            }
            side={stats.ahead.years ? sideOf(stats.ahead.mean_pct) : undefined}
          />
        ) : null}
        <Stat
          label={`${weekdayName} on average`}
          value={weekday.samples ? formatSignedPercent(weekday.mean_pct, 2) : "Not enough days"}
          note={weekday.samples ? yearsUp(weekday, "days") : "Needs more days"}
          side={weekday.samples ? sideOf(weekday.mean_pct) : undefined}
        />
        <Stat
          label={isToday ? "This year" : `Year to ${utcShortDate(through)}`}
          value={yearSoFar == null ? "No price yet" : formatSignedPercent(yearSoFar)}
          note={
            typical === undefined
              ? "No typical year yet"
              : `Typical ${formatSignedPercent(typical)}`
          }
          side={sideOf(yearSoFar)}
        />
      </Stats>

      <YearChart stats={stats} week={sameYear ? season.week : stats.this_week} />

      <div className={styles.grid2}>
        <section className={styles.card} aria-label="By month">
          <h3 className={styles.chartTitle}>By month</h3>
          <MonthBars stats={stats} month={season.month} />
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
function Badges({ read: { stats, stale } }: { read: MarketSeasonality }) {
  return (
    <span className={styles.badges}>
      {stats.volatility ? (
        <Badge tone={REGIME_TONE[stats.volatility.regime]}>
          {REGIME_LABELS[stats.volatility.regime]} volatility
        </Badge>
      ) : null}
      {stale ? <Badge tone="danger">Out of date</Badge> : null}
    </span>
  );
}

/** The figures of a month, weekday or hour that its bars and readouts say. */
type Period = Pick<PeriodStat, "mean_pct" | "ups" | "samples">;

function periodText(name: string, stat: Period, unit = "years", digits = 1) {
  if (!stat.samples) return `${name}: not enough history`;
  return `${name}: ${formatSignedPercent(stat.mean_pct, digits)} on average, ${yearsUp(stat, unit).toLowerCase()}`;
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
      <span data-direction={sideOf(stat.mean_pct)}>
        {formatSignedPercent(stat.mean_pct, digits)} average
      </span>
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
        format={(value) => formatSignedPercent(value)}
      />
      <span className={styles.months} aria-hidden="true">
        {MONTH_NAMES.map((month) => (
          <span key={month}>{month}</span>
        ))}
      </span>
    </section>
  );
}

/** How big each UTC hour's move is on average, colored by which way it has leaned. */
function HourBars({ stats }: { stats: MarketStats }) {
  const { busiest, calmest } = hourExtremes(stats);
  const hour = (index: number) => clockTime(index * 60);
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
              <span data-direction={sideOf(stat.mean_pct)}>
                {formatSignedPercent(stat.mean_pct, 3)} lean
              </span>
            </>
          ),
          description: `${hour(index)} UTC: ${stat.mean_abs_pct.toFixed(2)}% average move, leaning ${formatSignedPercent(stat.mean_pct, 3)}`,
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
          <p className={styles.cardNote}>{ordinal(volatility.percentile)} percentile of the year</p>
          <Track
            look="percentile"
            at={volatility.percentile}
            side={crowdedSide(volatility.percentile)}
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
        <p className={styles.cardNote}>Needs more daily prices.</p>
      )}
    </section>
  );
}

function RangeCard({ stats }: { stats: MarketStats }) {
  const range = stats.range;
  const price = (value: number) => value.toLocaleString(undefined, { maximumSignificantDigits: 6 });
  const at = range ? rangeShare(stats.last_close, range.low_52w, range.high_52w) * 100 : 0;
  return (
    <section className={styles.card} aria-label="Year's range">
      <h3 className={styles.chartTitle}>Year&apos;s range</h3>
      {range ? (
        <>
          <p className={styles.cardValue}>{formatSignedPercent(range.from_high_pct)}</p>
          <p className={styles.cardNote}>From the high</p>
          <Track
            look="range"
            at={at}
            label={`At ${at.toFixed(0)}% of the way from the year's low to its high`}
          />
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
        <p className={styles.cardNote}>Needs a year of daily prices.</p>
      )}
    </section>
  );
}

/** Fixed filler for the skeleton, built from the charts' own classes so each card is as tall as
 *  the one that replaces it. */
function SeasonsSample() {
  return (
    <div className={styles.seasons}>
      <StatsSample look="tiles" />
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
        <FigureCardSample title="30 day volatility" track="percentile" />
        <FigureCardSample title="Year's range" track="range" />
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

function FigureCardSample({ title, track }: { title: string; track: TrackLook }) {
  return (
    <div className={styles.card}>
      <span className={styles.chartTitle}>{title}</span>
      <p className={styles.cardValue}>Value</p>
      <p className={styles.cardNote}>A short note</p>
      <TrackSample look={track} />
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
