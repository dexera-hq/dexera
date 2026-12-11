"use client";

import type {
  CotMarket,
  InstrumentId,
  PositioningHistory,
  PositioningOverview,
  PositioningSummary,
} from "@dexera/api-client";
import { useMemo } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { LineChart, type LineChartSeries } from "@/components/arc/line-chart/line-chart";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import type { LoadingSampleProps } from "@/components/loading/loading";
import { formatCount, formatSigned, ordinal } from "@/lib/market-format";
import { useFetched } from "@/lib/use-fetched";
import { fetchPositioning, fetchPositioningHistory } from "./api";
import styles from "./context.module.css";
import {
  BoardList,
  BoardRow,
  BoardSample,
  BoardSplit,
  DetailHead,
  PercentileScale,
} from "./context-board";
import { CHART_SAMPLE_TEXT, NetLine, Track } from "./context-charts";
import { ContextEmpty } from "./context-empty";
import {
  CROWDING_LABELS,
  CROWDING_SIDE,
  CROWDING_TONE,
  FUTURES_GROUPS,
  FUTURES_LABELS,
  GROUP_LABELS,
} from "./context-labels";
import {
  crowdedSide,
  historyText,
  percentileText,
  positioningOf,
  weekStreakText,
} from "./context-model";
import { utcFullDate, utcShortDate } from "./day";
import { sideOf, symbolOf } from "./labels";
import { Stat, Stats } from "./stat";

/** The scale's ends. */
const SCALE_ENDS = ["Most short", "Most long"] as const;

/** "82nd percentile of 3 years". */
const positioningPercentileText = (summary: PositioningSummary) =>
  percentileText(summary.percentile, historyText(summary.weeks));

/** The percentile as a track, read out in words. */
const PercentileTrack = ({ summary }: { summary: PositioningSummary }) => (
  <Track
    look="percentile"
    at={summary.percentile}
    side={crowdedSide(summary.percentile)}
    label={positioningPercentileText(summary)}
  />
);

/** The skeleton of the tab and its label, also shown before the reader's day is known. */
export const POSITIONING_WAIT: LoadingSampleProps = {
  label: "Loading positioning",
  sample: <PositioningSample />,
};

/** Positioning: where large speculators stand in the futures markets Dexera follows, against
 *  their history, as of the day shown, with one market's weeks beside the list. */
export function PositioningPanel({
  asOf,
  focus,
  picked,
  onPick,
}: {
  /** The end of the day shown, or undefined for now. */
  asOf: number | undefined;
  /** The market the page follows: its futures open when it has them. */
  focus: InstrumentId | null;
  /** The futures open otherwise. */
  picked: CotMarket;
  onPick: (summary: PositioningSummary) => void;
}) {
  const overview = useFetched(
    (signal) => fetchPositioning({ as_of_ms: asOf }, signal),
    "We couldn't load positioning. Try again.",
    String(asOf),
  );
  return (
    <FetchedView state={overview.state} {...POSITIONING_WAIT} onRetry={overview.reload}>
      {(data) => (
        <PositioningBoard
          overview={data}
          asOf={asOf}
          focus={focus}
          picked={picked}
          onPick={onPick}
        />
      )}
    </FetchedView>
  );
}

function PositioningBoard({
  overview,
  asOf,
  focus,
  picked,
  onPick,
}: {
  overview: PositioningOverview;
  asOf: number | undefined;
  focus: InstrumentId | null;
  picked: CotMarket;
  onPick: (summary: PositioningSummary) => void;
}) {
  const byMarket = new Map(overview.markets.map((summary) => [summary.market, summary]));
  if (byMarket.size === 0)
    return (
      <ContextEmpty
        title="No positioning yet"
        description="Where large speculators stand shows up here once the first report is in."
      />
    );
  const focused = positioningOf(overview, focus);
  const chosen = focused ?? byMarket.get(picked) ?? overview.markets[0]!;
  return (
    <>
      {focus && !focused ? (
        <p className={styles.note}>No futures positioning for {symbolOf(focus)}.</p>
      ) : null}
      <BoardSplit
        list={
          <BoardList
            groups={FUTURES_GROUPS.map((group) => ({
              title: group.title,
              rows: group.markets.flatMap((key) => {
                const summary = byMarket.get(key);
                return summary
                  ? [
                      {
                        key,
                        row: (
                          <PositioningRow
                            summary={summary}
                            chosen={key === chosen.market}
                            onPick={() => onPick(summary)}
                          />
                        ),
                      },
                    ]
                  : [];
              }),
            }))}
          />
        }
        detail={<PositioningDetail summary={chosen} asOf={asOf} />}
      />
    </>
  );
}

function PositioningRow({
  summary,
  chosen,
  onPick,
}: {
  summary: PositioningSummary;
  chosen: boolean;
  onPick: () => void;
}) {
  const name = FUTURES_LABELS[summary.market];
  return (
    <BoardRow
      market={summary.instrument}
      name={name}
      label={`${name}: ${CROWDING_LABELS[summary.crowding]}, ${positioningPercentileText(summary)}.`}
      track={<PercentileTrack summary={summary} />}
      figure={CROWDING_LABELS[summary.crowding]}
      side={CROWDING_SIDE[summary.crowding]}
      spark={<NetLine values={summary.recent} label="Speculators' net over the last year" />}
      chosen={chosen}
      onPick={onPick}
    />
  );
}

/** One market: its figures, then every group's net week by week. Switching market keeps the last
 *  one's chart, dimmed, until the next arrives, so nothing on the page jumps. */
function PositioningDetail({
  summary,
  asOf,
}: {
  summary: PositioningSummary;
  asOf: number | undefined;
}) {
  const history = useFetched(
    (signal) => fetchPositioningHistory(summary.market, { as_of_ms: asOf }, signal),
    "We couldn't load this market's weeks. Try again.",
    `${summary.market}:${asOf}`,
  );
  const name = FUTURES_LABELS[summary.market];
  return (
    <section className={styles.detail} aria-label={`${name} positioning`}>
      <DetailHead key={`${summary.market}-head`} market={summary.instrument} title={name}>
        <Badge tone={CROWDING_TONE[summary.crowding]}>{CROWDING_LABELS[summary.crowding]}</Badge>
        {summary.stale ? <Badge tone="danger">Out of date</Badge> : null}
      </DetailHead>
      <Stats key={`${summary.market}-stats`} look="pairs" className={styles.detailStats}>
        <Stat
          label="Speculators' net"
          value={formatCount(summary.net)}
          note={`${summary.net_share.toFixed(1)}% of open interest`}
          side={sideOf(summary.net)}
        />
        <Stat
          label="Last week"
          value={
            summary.net_change == null ? "No change yet" : formatCount(summary.net_change, true)
          }
          note={weekStreakText(summary.streak)}
          side={sideOf(summary.net_change)}
        />
        <Stat
          label={`Against ${historyText()}`}
          value={`${ordinal(summary.percentile)} percentile`}
          note={`${formatSigned(summary.z_score)} σ from the average`}
        />
        <Stat
          label="Open interest"
          value={formatCount(summary.open_interest)}
          note={
            summary.open_interest_change == null
              ? "Contracts"
              : `${formatCount(summary.open_interest_change, true)} on the week`
          }
        />
      </Stats>
      <PercentileScale track={<PercentileTrack summary={summary} />} ends={SCALE_ENDS} />
      <FetchedView
        state={history.state}
        label="Loading weeks"
        sample={<GroupChartSample />}
        onRetry={history.reload}
      >
        {(data) =>
          data && data.weeks.length > 1 ? (
            <div className={styles.pendable} data-pending={history.pending || undefined}>
              <GroupChart history={data} />
            </div>
          ) : null
        }
      </FetchedView>
    </section>
  );
}

/** The groups' colors in order; the frame's neutral series serves the rest. */
const GROUP_COLORS = [
  "var(--series-1)",
  "var(--series-2)",
  "var(--series-3)",
  "var(--series-4)",
] as const;
const groupColor = (index: number) => GROUP_COLORS[index] ?? "var(--series-neutral)";

/** Every group's net, week by week, the speculators first and the others to switch on. */
function GroupChart({ history }: { history: PositioningHistory }) {
  const { series, data, hidden } = useMemo(() => {
    const speculators = history.summary.speculators;
    const order = [speculators, ...history.groups.filter((group) => group !== speculators)];
    const series: LineChartSeries[] = order.map((group, index) => ({
      key: group,
      label: GROUP_LABELS[group],
      color: groupColor(index),
      area: index === 0,
    }));
    const data = history.weeks.map((week) => ({
      key: String(week.report_date_ms),
      label: utcFullDate(week.report_date_ms),
      axisLabel: utcShortDate(week.report_date_ms),
      values: Object.fromEntries(week.groups.map((group) => [group.group, group.net])),
    }));
    return { series, data, hidden: order.slice(2) };
  }, [history]);
  return (
    <div className={styles.chart}>
      <h3 className={styles.chartTitle}>Net contracts by group</h3>
      <LineChart
        data={data}
        series={series}
        label={`${FUTURES_LABELS[history.summary.market]} net contracts by group`}
        unit="contracts"
        height={260}
        includeZero
        curve="linear"
        defaultHiddenSeries={hidden}
        categoryLabel="Week"
        formatValue={(value) => formatCount(value)}
      />
    </div>
  );
}

/** The groups' names, as most markets report them, so the legend wraps as the real one does. */
const SAMPLE_GROUPS: LineChartSeries[] = (
  ["leveraged_funds", "dealers", "asset_managers", "other_reportables", "small_traders"] as const
).map((group, index) => ({
  key: group,
  label: GROUP_LABELS[group],
  color: groupColor(index),
}));

/** The weeks' chart without its weeks: its title, legend and plot, at the real chart's size. */
function GroupChartSample() {
  return (
    <div className={styles.chart}>
      <span className={styles.chartTitle}>Net contracts by group</span>
      <LineChart
        data={[]}
        series={SAMPLE_GROUPS}
        label="Net contracts by group"
        height={260}
        emptyLabel=""
        {...CHART_SAMPLE_TEXT}
      />
    </div>
  );
}

/** Fixed filler with the board's layout: every followed market in its group, and one market's
 *  figures, scale and weeks. */
function PositioningSample() {
  return (
    <BoardSample
      groups={FUTURES_GROUPS.map((group) => ({ title: group.title, rows: group.markets.length }))}
      figure="Leaning"
      badge="Leaning"
      ends={SCALE_ENDS}
      chart={<GroupChartSample />}
    />
  );
}
