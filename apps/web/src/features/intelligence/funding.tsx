"use client";

import type {
  FundingHistory,
  FundingOverview,
  FundingSummary,
  InstrumentId,
  MarketFunding,
} from "@dexera/api-client";
import { useMemo, useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { LineChart, type LineChartSeries } from "@/components/arc/line-chart/line-chart";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { SampleCircle } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { formatSigned, formatSignedPercent, ordinal } from "@/lib/market-format";
import { DAY_MS, formatTime } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchFunding, fetchFundingHistory } from "./api";
import styles from "./context.module.css";
import { CHART_SAMPLE_TEXT, NetLine, Track, TrackSample } from "./context-charts";
import { ContextEmpty } from "./context-empty";
import { CROWDING_LABELS, CROWDING_SIDE, CROWDING_TONE } from "./context-labels";
import { MarketPicker } from "./filters";
import {
  bucketRates,
  DIVERGENCE_LABELS,
  DIVERGENCE_SIDE,
  percentileText,
  STREAK_SIDE,
  streakText,
} from "./funding-model";
import { sideOf, symbolOf } from "./labels";
import { MIN_SPAN_DAYS, SpanBrush, SpanBrushSample } from "./span-brush";
import { Stat, Stats, StatsSample } from "./stat";

/** How many markets each end of the list shows. */
const LIST_EACH = 6;

/** Spans one click away on the chart's strip. */
const SPAN_MARKS: readonly number[] = [90, 30, 7];

/** The hours each of the chart's points averages, so a span stays near a few hundred points. */
const pointHours = (days: number) => (days <= 10 ? 1 : days <= 45 ? 4 : 12);

// Settlements are hourly, so points read in the viewer's time zone.
const pointDay = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const pointMoment = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** "+12.4% a year". */
const aprText = (apr: number) => `${formatSignedPercent(apr)} a year`;

/** The latest rate's place in 90 days, read out in words. */
const PercentileTrack = ({ summary }: { summary: FundingSummary }) => {
  const window = summary.windows.find((each) => each.days === 90) ?? summary.windows.at(-1);
  if (!window) return <TrackSample look="percentile" />;
  return (
    <Track
      look="percentile"
      at={window.percentile}
      side={CROWDING_SIDE[summary.crowding]}
      label={percentileText(window.percentile, window.days)}
    />
  );
};

/** The skeleton of the tab and its label, also shown before the reader's day is known. */
export const FUNDING_WAIT = { label: "Loading funding", sample: <FundingSample /> };

/** Funding: what each side pays to hold a perpetual, the markets where it is most one sided, and
 *  one market's rates over 90 days beside the list. */
export function FundingPanel({
  market,
  onMarket,
}: {
  market: InstrumentId;
  onMarket: (market: InstrumentId) => void;
}) {
  const overview = useFetched(
    (signal) => fetchFunding(signal),
    "We couldn't load funding. Try again.",
    "funding",
  );
  return (
    <>
      <div className={styles.toolbar}>
        <MarketPicker value={market} onChange={onMarket} />
      </div>
      <FetchedView state={overview.state} {...FUNDING_WAIT} onRetry={overview.reload}>
        {(data) => <FundingBoard overview={data} market={market} onMarket={onMarket} />}
      </FetchedView>
    </>
  );
}

function FundingBoard({
  overview,
  market,
  onMarket,
}: {
  overview: FundingOverview;
  market: InstrumentId;
  onMarket: (market: InstrumentId) => void;
}) {
  if (overview.markets.length === 0)
    return (
      <ContextEmpty
        title="No funding yet"
        description="What longs and shorts pay shows up here once the first rates are in."
      />
    );
  const byApr = [...overview.markets].sort(
    (a, b) => b.summary.latest_apr_pct - a.summary.latest_apr_pct,
  );
  const longs = byApr.filter((each) => each.summary.latest_apr_pct > 0).slice(0, LIST_EACH);
  const shorts = byApr
    .filter((each) => each.summary.latest_apr_pct < 0)
    .reverse()
    .slice(0, LIST_EACH);
  const chosen = overview.markets.find((each) => each.summary.instrument === market);
  const groups = [
    { title: "Longs pay most", rows: longs },
    { title: "Shorts pay most", rows: shorts },
  ];
  return (
    <div className={styles.split}>
      <div className={styles.list}>
        {groups.map((group) =>
          group.rows.length === 0 ? null : (
            <section key={group.title} className={styles.listGroup} aria-label={group.title}>
              <h2 className={styles.listTitle}>{group.title}</h2>
              <ul className={styles.rows}>
                {group.rows.map((each) => (
                  <li key={each.summary.instrument}>
                    <FundingRow
                      funding={each}
                      chosen={each.summary.instrument === market}
                      onPick={() => onMarket(each.summary.instrument)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ),
        )}
      </div>
      {chosen ? (
        <FundingDetail funding={chosen} />
      ) : (
        <div className={styles.detail}>
          <ContextEmpty
            title="Not read yet"
            description={`${symbolOf(market)}'s funding shows up here soon.`}
          />
        </div>
      )}
    </div>
  );
}

function FundingRow({
  funding,
  chosen,
  onPick,
}: {
  funding: MarketFunding;
  chosen: boolean;
  onPick: () => void;
}) {
  const { summary } = funding;
  const symbol = symbolOf(summary.instrument);
  return (
    <button
      type="button"
      className={styles.row}
      aria-pressed={chosen}
      aria-label={`${symbol}: ${aprText(summary.latest_apr_pct)}, ${CROWDING_LABELS[summary.crowding].toLowerCase()}${funding.stale ? ", out of date" : ""}.`}
      onClick={onPick}
    >
      <span className={styles.rowName}>
        <MarketLogo market={summary.instrument} size={20} />
        <span className={styles.rowLabel}>{symbol}</span>
      </span>
      <span className={styles.rowTrack}>
        <PercentileTrack summary={summary} />
      </span>
      <span className={styles.rowFigure} data-direction={sideOf(summary.latest_apr_pct)}>
        {formatSignedPercent(summary.latest_apr_pct)}
      </span>
      <span className={styles.rowSpark}>
        <NetLine values={summary.daily_apr_pct} label="Funding over the last 30 days" />
      </span>
    </button>
  );
}

/** One market: its figures, where the latest rate sits in 90 days, and its rates over time.
 *  Switching market keeps the last one's chart, dimmed, until the next arrives. */
function FundingDetail({ funding }: { funding: MarketFunding }) {
  const { summary } = funding;
  const history = useFetched(
    (signal) => fetchFundingHistory(summary.instrument, signal),
    "We couldn't load this market's rates. Try again.",
    summary.instrument,
  );
  const symbol = symbolOf(summary.instrument);
  const week = summary.windows.find((each) => each.days === 7);
  const month = summary.windows.find((each) => each.days === 30);
  const longest = summary.windows.at(-1);
  return (
    <section className={styles.detail} aria-label={`${symbol} funding`}>
      <header key={`${summary.instrument}-head`} className={styles.detailHead}>
        <div className={styles.detailName}>
          <MarketLogo market={summary.instrument} size={28} />
          <h2 className={styles.detailTitle}>{symbol}</h2>
          <Badge tone={CROWDING_TONE[summary.crowding]}>{CROWDING_LABELS[summary.crowding]}</Badge>
          {funding.stale ? <Badge tone="danger">Out of date</Badge> : null}
        </div>
      </header>
      <Stats key={`${summary.instrument}-stats`} look="pairs" className={styles.detailStats}>
        <Stat
          label="Latest"
          value={aprText(summary.latest_apr_pct)}
          note={`${formatTime(summary.latest_ms)}, ${streakText(summary.streak).toLowerCase()}`}
          side={STREAK_SIDE[summary.streak.side]}
        />
        <Stat
          label="7 day mean"
          value={week ? aprText(week.mean_apr_pct) : "Not enough hours"}
          note={month ? `30 day mean ${formatSignedPercent(month.mean_apr_pct)}` : "Needs a month"}
          side={sideOf(week?.mean_apr_pct)}
        />
        <Stat
          label={longest ? `Against ${longest.days} days` : "Against its history"}
          value={longest ? `${ordinal(longest.percentile)} percentile` : "None"}
          note={
            longest
              ? `${formatSignedPercent(longest.min_apr_pct)} to ${formatSignedPercent(longest.max_apr_pct)}`
              : "Needs more hours"
          }
        />
        <Stat
          label="Against price"
          value={DIVERGENCE_LABELS[summary.divergence]}
          note={
            summary.price_change_7d_pct == null
              ? `Trend ${formatSigned(summary.trend_apr_pct)} points`
              : `Price ${formatSignedPercent(summary.price_change_7d_pct)} in 7 days, trend ${formatSigned(summary.trend_apr_pct)} points`
          }
          side={DIVERGENCE_SIDE[summary.divergence]}
        />
      </Stats>
      <div className={styles.scale}>
        <PercentileTrack summary={summary} />
        <div className={styles.scaleLabels} aria-hidden="true">
          <span>Shorts pay most</span>
          <span>Longs pay most</span>
        </div>
      </div>
      <FetchedView
        state={history.state}
        label="Loading rates"
        sample={<RateChartSample />}
        onRetry={history.reload}
      >
        {(data) =>
          data && data.apr_pct.some((value) => value != null) ? (
            <div className={styles.pendable} data-pending={history.pending || undefined}>
              <RateChart history={data} />
            </div>
          ) : null
        }
      </FetchedView>
    </section>
  );
}

const RATE_SERIES: LineChartSeries[] = [
  { key: "apr", label: "Funding a year", color: "var(--series-1)", area: true },
];

/** The rates over the span picked on the strip below, annualized, around zero. The strip holds the
 *  whole history, so the span is picked against it. */
function RateChart({ history }: { history: FundingHistory }) {
  const totalDays = Math.max(
    MIN_SPAN_DAYS,
    Math.round((history.apr_pct.length * Math.max(1, history.step_ms)) / DAY_MS),
  );
  const [picked, setDays] = useState(30);
  const days = Math.min(picked, totalDays);
  const data = useMemo(
    () =>
      bucketRates(history, days, pointHours(days)).map((point) => ({
        key: String(point.at),
        label: pointMoment.format(point.at),
        axisLabel: pointDay.format(point.at),
        values: { apr: point.value },
      })),
    [history, days],
  );
  const strip = useMemo(() => bucketRates(history, totalDays, 12), [history, totalDays]);
  // While the history fills, its start is a mark of its own, and marks too near it give way.
  const marks = SPAN_MARKS.filter((mark) => mark === totalDays || mark <= totalDays * 0.85);
  if (!marks.includes(totalDays)) marks.unshift(totalDays);
  return (
    <div className={styles.chart}>
      <div className={styles.chartHead}>
        <h3 className={styles.chartTitle}>Funding a year</h3>
        <span className={styles.chartValue}>Last {days} days</span>
      </div>
      <LineChart
        data={data}
        series={RATE_SERIES}
        label={`${symbolOf(history.summary.instrument)} funding, annualized`}
        unit="%"
        height={240}
        includeZero
        curve="linear"
        legend={false}
        categoryLabel="Time"
        formatValue={(value) => formatSignedPercent(value)}
        formatTick={(value) => `${Math.round(value)}%`}
      />
      <SpanBrush
        points={strip}
        totalDays={totalDays}
        days={days}
        marks={marks}
        named={SPAN_MARKS}
        onChange={setDays}
      />
    </div>
  );
}

function RateChartSample() {
  return (
    <div className={styles.chart}>
      <div className={styles.chartHead}>
        <span className={styles.chartTitle}>Funding a year</span>
        <span className={styles.chartValue}>Recent days</span>
      </div>
      <LineChart
        data={[]}
        series={RATE_SERIES}
        label="Funding a year"
        height={240}
        emptyLabel=""
        {...CHART_SAMPLE_TEXT}
      />
      <SpanBrushSample />
    </div>
  );
}

/** Fixed filler with the board's layout. */
function FundingSample() {
  return (
    <div className={styles.split}>
      <div className={styles.list}>
        {["Longs pay most", "Shorts pay most"].map((title) => (
          <div key={title} className={styles.listGroup}>
            <span className={styles.listTitle}>{title}</span>
            <ul className={styles.rows}>
              {Array.from({ length: LIST_EACH }, (_, row) => (
                <li key={row} className={styles.row}>
                  <span className={styles.rowName}>
                    <SampleCircle size={20} />
                    <span className={styles.rowLabel}>Market</span>
                  </span>
                  <span className={styles.rowTrack}>
                    <TrackSample look="percentile" />
                  </span>
                  <span className={styles.rowFigure}>Paying</span>
                  <span className={styles.rowSpark} skullet-block="" />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className={styles.detail}>
        <div className={styles.detailHead}>
          <div className={styles.detailName}>
            <SampleCircle size={28} />
            <span className={styles.detailTitle}>Market</span>
            <Badge>Neutral</Badge>
          </div>
        </div>
        <StatsSample look="pairs" />
        <div className={styles.scale}>
          <TrackSample look="percentile" />
          <div className={styles.scaleLabels}>
            <span>Shorts pay most</span>
            <span>Longs pay most</span>
          </div>
        </div>
        <RateChartSample />
      </div>
    </div>
  );
}
