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
import { formatSigned, formatSignedPercent, ordinal } from "@/lib/market-format";
import { DAY_MS, formatTime } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchFunding, fetchFundingHistory } from "./api";
import styles from "./context.module.css";
import {
  BoardList,
  BoardRow,
  BoardSample,
  BoardSplit,
  DetailHead,
  PercentileScale,
} from "./context-board";
import { CHART_SAMPLE_TEXT, NetLine, Track, TrackSample } from "./context-charts";
import { ContextEmpty } from "./context-empty";
import { CROWDING_LABELS, CROWDING_SIDE, CROWDING_TONE } from "./context-labels";
import { MarketPicker } from "./filters";
import {
  aprText,
  bucketRates,
  DIVERGENCE_LABELS,
  DIVERGENCE_SIDE,
  FUNDING_WINDOWS,
  fundingPercentileText,
  fundingStreakText,
  MONTH_DAYS,
  STREAK_SIDE,
  WEEK_DAYS,
  windowOf,
} from "./funding-model";
import { sideOf, symbolOf } from "./labels";
import { MIN_SPAN_DAYS, SpanBrush, SpanBrushSample } from "./span-brush";
import { Stat, Stats } from "./stat";

/** How many markets each end of the list shows. */
const LIST_EACH = 6;

/** The two ends of the list, and the scale's ends. */
const LONGS_PAY = "Longs pay most";
const SHORTS_PAY = "Shorts pay most";
const SCALE_ENDS = [SHORTS_PAY, LONGS_PAY] as const;

/** Spans one click away on the chart's strip, longest first. */
const SPAN_MARKS = [...FUNDING_WINDOWS].reverse();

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

/** The latest rate's place in its longest window, read out in words. */
const PercentileTrack = ({ summary }: { summary: FundingSummary }) => {
  const window = summary.windows.at(-1);
  if (!window) return <TrackSample look="percentile" />;
  return (
    <Track
      look="percentile"
      at={window.percentile}
      side={CROWDING_SIDE[summary.crowding]}
      label={fundingPercentileText(window.percentile, window.days)}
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
  const row = (funding: MarketFunding) => ({
    key: funding.summary.instrument,
    row: (
      <FundingRow
        funding={funding}
        chosen={funding.summary.instrument === market}
        onPick={() => onMarket(funding.summary.instrument)}
      />
    ),
  });
  return (
    <BoardSplit
      list={
        <BoardList
          groups={[
            { title: LONGS_PAY, rows: longs.map(row) },
            { title: SHORTS_PAY, rows: shorts.map(row) },
          ]}
        />
      }
      detail={
        chosen ? (
          <FundingDetail funding={chosen} />
        ) : (
          <div className={styles.detail}>
            <ContextEmpty
              title="Not read yet"
              description={`${symbolOf(market)}'s funding shows up here soon.`}
            />
          </div>
        )
      }
    />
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
    <BoardRow
      market={summary.instrument}
      name={symbol}
      label={`${symbol}: ${aprText(summary.latest_apr_pct)}, ${CROWDING_LABELS[summary.crowding].toLowerCase()}${funding.stale ? ", out of date" : ""}.`}
      track={<PercentileTrack summary={summary} />}
      figure={formatSignedPercent(summary.latest_apr_pct)}
      side={sideOf(summary.latest_apr_pct)}
      spark={<NetLine values={summary.daily_apr_pct} label="Funding over the last 30 days" />}
      chosen={chosen}
      onPick={onPick}
    />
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
  const week = windowOf(summary, WEEK_DAYS);
  const month = windowOf(summary, MONTH_DAYS);
  const longest = summary.windows.at(-1);
  return (
    <section className={styles.detail} aria-label={`${symbol} funding`}>
      <DetailHead key={`${summary.instrument}-head`} market={summary.instrument} title={symbol}>
        <Badge tone={CROWDING_TONE[summary.crowding]}>{CROWDING_LABELS[summary.crowding]}</Badge>
        {funding.stale ? <Badge tone="danger">Out of date</Badge> : null}
      </DetailHead>
      <Stats key={`${summary.instrument}-stats`} look="pairs" className={styles.detailStats}>
        <Stat
          label="Latest"
          value={aprText(summary.latest_apr_pct)}
          note={`${formatTime(summary.latest_ms)}, ${fundingStreakText(summary.streak).toLowerCase()}`}
          side={STREAK_SIDE[summary.streak.side]}
        />
        <Stat
          label={`${WEEK_DAYS} day mean`}
          value={week ? aprText(week.mean_apr_pct) : "Not enough hours"}
          note={
            month
              ? `${MONTH_DAYS} day mean ${formatSignedPercent(month.mean_apr_pct)}`
              : "Needs a month"
          }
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
      <PercentileScale track={<PercentileTrack summary={summary} />} ends={SCALE_ENDS} />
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
  const [picked, setDays] = useState<number>(MONTH_DAYS);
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

/** Fixed filler with the board's layout: a full list at each end, and one market's figures,
 *  scale and rates. */
function FundingSample() {
  return (
    <BoardSample
      groups={[
        { title: LONGS_PAY, rows: LIST_EACH },
        { title: SHORTS_PAY, rows: LIST_EACH },
      ]}
      figure="Paying"
      badge="Neutral"
      ends={SCALE_ENDS}
      chart={<RateChartSample />}
    />
  );
}
