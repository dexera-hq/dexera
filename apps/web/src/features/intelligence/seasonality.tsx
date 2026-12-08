"use client";

import type { InstrumentId, MarketStats } from "@dexera/api-client";
import { useMemo } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Select } from "@/components/arc/select/select";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { NEWS_MARKETS } from "@/lib/intelligence-view";
import { relativeTime } from "@/lib/time";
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
import { symbolOf } from "./labels";

const OPTIONS = NEWS_MARKETS.map((market) => ({ value: market, label: symbolOf(market) }));

/** Seasonality: how one market has done by month, weekday and hour, its typical year against this
 *  one, and its volatility, correlation and range now. */
export function SeasonalityPanel({
  market,
  onMarket,
}: {
  market: InstrumentId;
  onMarket: (market: InstrumentId) => void;
}) {
  return (
    <>
      <div className={styles.toolbar}>
        <p className={styles.lede}>
          How a market has behaved at this time of year, and how it moves now.
        </p>
        <div className={styles.picker}>
          <Select
            label="Market"
            value={market}
            onValueChange={(value) => {
              const next = NEWS_MARKETS.find((known) => known === value);
              if (next) onMarket(next);
            }}
            options={OPTIONS}
          />
        </div>
      </div>
      <MarketSeasons key={market} market={market} />
    </>
  );
}

function MarketSeasons({ market }: { market: InstrumentId }) {
  const stats = useFetched(
    (signal) => fetchSeasonality(market, signal),
    "We couldn't load this market's seasonality. Try again.",
  );
  return (
    <FetchedView
      state={stats.state}
      label="Loading seasonality"
      sample={<SeasonsSample />}
      onRetry={stats.reload}
    >
      {(data) =>
        data ? (
          <Seasons stats={data} />
        ) : (
          <ContextEmpty
            title="Not worked out yet"
            description={`${symbolOf(market)}'s seasonality shows up here once it is computed, within a few hours.`}
          />
        )
      }
    </FetchedView>
  );
}

function Seasons({ stats }: { stats: MarketStats }) {
  const month = new Date(stats.computed_at_ms).getUTCMonth();
  const thisMonth = stats.months[month]!;
  const typical = typicalAt(stats, stats.this_week);
  const stale = Date.now() - stats.computed_at_ms > STATS_STALE_MS;
  const symbol = symbolOf(stats.instrument);
  return (
    <div className={styles.seasons}>
      <header className={styles.detailHead}>
        <div className={styles.detailName}>
          <MarketLogo market={stats.instrument} size={28} />
          <h2 className={styles.detailTitle}>{symbol}</h2>
          {stats.volatility ? (
            <Badge tone={stats.volatility.regime === "normal" ? "neutral" : "warning"}>
              {REGIME_LABELS[stats.volatility.regime]} volatility
            </Badge>
          ) : null}
          {stale ? <Badge tone="danger">Out of date</Badge> : null}
        </div>
        <p className={styles.detailNote}>
          From {stats.years} {stats.years === 1 ? "year" : "years"} of daily prices. Worked out{" "}
          {relativeTime(stats.computed_at_ms, Date.now())}.
        </p>
      </header>

      <dl className={styles.stats}>
        <Figure
          label={`${MONTH_NAMES[month]} on average`}
          value={thisMonth.samples ? signedPct(thisMonth.mean_pct) : "Not enough years"}
          note={thisMonth.samples ? yearsUp(thisMonth) : "Needs a full month"}
          direction={thisMonth.samples ? signOf(thisMonth.mean_pct) : undefined}
        />
        <Figure
          label={`Next ${stats.ahead.weeks} weeks`}
          value={stats.ahead.years ? signedPct(stats.ahead.mean_pct) : "Not enough years"}
          note={
            stats.ahead.years
              ? yearsUp({ hit_rate: stats.ahead.hit_rate, samples: stats.ahead.years })
              : "Needs a past year"
          }
          direction={stats.ahead.years ? signOf(stats.ahead.mean_pct) : undefined}
        />
        <Figure
          label="This year"
          value={
            stats.year_to_date_pct == null ? "No price yet" : signedPct(stats.year_to_date_pct)
          }
          note={
            typical === undefined ? "No typical year yet" : `Typical by now ${signedPct(typical)}`
          }
          direction={signOf(stats.year_to_date_pct)}
        />
        <Figure
          label="This month"
          value={
            stats.month_to_date_pct == null ? "No price yet" : signedPct(stats.month_to_date_pct)
          }
          note={
            thisMonth.samples
              ? `Typical month ${signedPct(thisMonth.median_pct)}, median`
              : "So far"
          }
          direction={signOf(stats.month_to_date_pct)}
        />
      </dl>

      <YearChart stats={stats} />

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
                current: index === month,
                readout: periodReadout(MONTH_NAMES[index]!, stat),
                description: periodText(MONTH_NAMES[index]!, stat),
              }),
            )}
            idle={periodReadout(MONTH_NAMES[month]!, thisMonth)}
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
                readout: periodReadout(WEEKDAY_NAMES[index]!, stat, "days", 2),
                description: periodText(WEEKDAY_NAMES[index]!, stat, "days", 2),
              }),
            )}
            idle={<span>Average daily return, in UTC days.</span>}
          />
        </section>
      </div>

      <section className={styles.card} aria-label="By hour">
        <h3 className={styles.chartTitle}>By hour, UTC</h3>
        <HourBars stats={stats} />
      </section>

      <div className={styles.grid3}>
        <VolatilityCard stats={stats} />
        <CorrelationCard stats={stats} />
        <RangeCard stats={stats} />
      </div>
    </div>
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

type Period = { mean_pct: number; median_pct: number; hit_rate: number; samples: number };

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

/** The typical year, week by week, against this year so far. */
function YearChart({ stats }: { stats: MarketStats }) {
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
        week={stats.this_week}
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
      <h3 className={styles.chartTitle}>Volatility</h3>
      {volatility ? (
        <>
          <p className={styles.cardValue}>{volatility.d30_pct.toFixed(0)}%</p>
          <p className={styles.statNote}>
            30 day, yearly rate. {ordinal(volatility.percentile)} percentile of the year.
          </p>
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

function CorrelationCard({ stats }: { stats: MarketStats }) {
  const correlation = stats.correlation;
  return (
    <section className={styles.card} aria-label="With Bitcoin">
      <h3 className={styles.chartTitle}>With Bitcoin</h3>
      {correlation ? (
        <>
          <p className={styles.cardValue}>{correlation.d30.toFixed(2)}</p>
          <p className={styles.statNote}>
            Correlation of daily returns over 30 days, from -1 to 1.
          </p>
          <dl className={styles.pairs}>
            <div>
              <dt>90 days</dt>
              <dd>{correlation.d90.toFixed(2)}</dd>
            </div>
            <div>
              <dt>Beta, 90 days</dt>
              <dd>{correlation.beta_90d.toFixed(2)}</dd>
            </div>
          </dl>
        </>
      ) : (
        <p className={styles.statNote}>
          {stats.instrument === NEWS_MARKETS[0] ? "This is Bitcoin." : "Needs more daily prices."}
        </p>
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
          <p className={styles.statNote}>
            From the year&apos;s high, {signedPct(range.from_low_pct)} from its low.
          </p>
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

function SeasonsSample() {
  return (
    <div className={styles.seasons}>
      <div className={styles.stats}>
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className={styles.stat}>
            <span className={styles.statLabel}>Figure</span>
            <span className={styles.statValue}>+0.0%</span>
            <span className={styles.statNote}>Up in some years</span>
          </div>
        ))}
      </div>
      <div className={styles.chartSample} skullet-block="" />
      <div className={styles.grid2}>
        <div className={styles.chartSample} skullet-block="" />
        <div className={styles.chartSample} skullet-block="" />
      </div>
    </div>
  );
}
