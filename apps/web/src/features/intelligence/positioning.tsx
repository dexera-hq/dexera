"use client";

import type {
  CotMarket,
  PositioningHistory,
  PositioningOverview,
  PositioningSummary,
} from "@dexera/api-client";
import { useMemo } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { LineChart, type LineChartSeries } from "@/components/arc/line-chart/line-chart";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { SampleCircle } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { formatCount, formatSigned, ordinal } from "@/lib/market-format";
import { useFetched } from "@/lib/use-fetched";
import { fetchPositioning, fetchPositioningHistory } from "./api";
import styles from "./context.module.css";
import { CHART_SAMPLE_TEXT, NetLine, Track, TrackSample } from "./context-charts";
import { ContextEmpty } from "./context-empty";
import {
  CROWDING_LABELS,
  CROWDING_SIDE,
  CROWDING_TONE,
  FUTURES_GROUPS,
  FUTURES_LABELS,
  GROUP_LABELS,
} from "./context-labels";
import { crowdedSide, historyText } from "./context-model";
import { utcFullDate, utcShortDate } from "./day";
import { sideOf } from "./labels";
import { Stat, Stats, StatsSample } from "./stat";

/** "Rising 3 weeks", "Falling 1 week", "Flat". */
function streakText(streak: number) {
  if (streak === 0) return "Flat";
  const weeks = Math.abs(streak);
  return `${streak > 0 ? "Rising" : "Falling"} ${weeks} ${weeks === 1 ? "week" : "weeks"}`;
}

/** "82nd percentile of 3 years". */
const percentileText = (summary: PositioningSummary) =>
  `${ordinal(summary.percentile)} percentile of ${historyText(summary.weeks)}`;

/** The percentile as a track, read out in words. */
const PercentileTrack = ({ summary }: { summary: PositioningSummary }) => (
  <Track
    look="percentile"
    at={summary.percentile}
    side={crowdedSide(summary.percentile)}
    label={percentileText(summary)}
  />
);

/** The skeleton of the tab and its label, also shown before the reader's day is known. */
export const POSITIONING_WAIT = { label: "Loading positioning", sample: <PositioningSample /> };

/** Positioning: where large speculators stand in the futures markets Dexera follows, against
 *  their history, as of the day shown, with one market's weeks beside the list. */
export function PositioningPanel({
  asOf,
  market,
  onMarket,
}: {
  /** The end of the day shown, or undefined for now. */
  asOf: number | undefined;
  market: CotMarket;
  onMarket: (market: CotMarket) => void;
}) {
  const overview = useFetched(
    (signal) => fetchPositioning({ as_of_ms: asOf }, signal),
    "We couldn't load positioning. Try again.",
    String(asOf),
  );
  return (
    <FetchedView state={overview.state} {...POSITIONING_WAIT} onRetry={overview.reload}>
      {(data) => (
        <PositioningBoard overview={data} asOf={asOf} market={market} onMarket={onMarket} />
      )}
    </FetchedView>
  );
}

function PositioningBoard({
  overview,
  asOf,
  market,
  onMarket,
}: {
  overview: PositioningOverview;
  asOf: number | undefined;
  market: CotMarket;
  onMarket: (market: CotMarket) => void;
}) {
  const byMarket = new Map(overview.markets.map((summary) => [summary.market, summary]));
  if (byMarket.size === 0)
    return (
      <ContextEmpty
        title="No positioning yet"
        description="Where large speculators stand shows up here once the first report is in."
      />
    );
  const chosen = byMarket.get(market) ?? overview.markets[0]!;
  return (
    <div className={styles.split}>
      <div className={styles.list}>
        {FUTURES_GROUPS.map((group) => {
          const rows = group.markets.flatMap((key) => byMarket.get(key) ?? []);
          if (rows.length === 0) return null;
          return (
            <section key={group.title} className={styles.listGroup} aria-label={group.title}>
              <h2 className={styles.listTitle}>{group.title}</h2>
              <ul className={styles.rows}>
                {rows.map((summary) => (
                  <li key={summary.market}>
                    <PositioningRow
                      summary={summary}
                      chosen={summary.market === chosen.market}
                      onPick={() => onMarket(summary.market)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <PositioningDetail summary={chosen} asOf={asOf} />
    </div>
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
    <button
      type="button"
      className={styles.row}
      aria-pressed={chosen}
      aria-label={`${name}: ${CROWDING_LABELS[summary.crowding]}, ${percentileText(summary)}.`}
      onClick={onPick}
    >
      <span className={styles.rowName}>
        {summary.instrument ? (
          <MarketLogo market={summary.instrument} size={20} />
        ) : (
          <span className={styles.rowDot} aria-hidden="true">
            {name.slice(0, 1)}
          </span>
        )}
        <span className={styles.rowLabel}>{name}</span>
      </span>
      <span className={styles.rowTrack}>
        <PercentileTrack summary={summary} />
      </span>
      <span className={styles.rowFigure} data-direction={CROWDING_SIDE[summary.crowding]}>
        {CROWDING_LABELS[summary.crowding]}
      </span>
      <span className={styles.rowSpark}>
        <NetLine values={summary.recent} label="Speculators' net over the last year" />
      </span>
    </button>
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
      <header key={`${summary.market}-head`} className={styles.detailHead}>
        <div className={styles.detailName}>
          {summary.instrument ? <MarketLogo market={summary.instrument} size={28} /> : null}
          <h2 className={styles.detailTitle}>{name}</h2>
          <Badge tone={CROWDING_TONE[summary.crowding]}>{CROWDING_LABELS[summary.crowding]}</Badge>
          {summary.stale ? <Badge tone="danger">Out of date</Badge> : null}
        </div>
      </header>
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
          note={streakText(summary.streak)}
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
      <PercentileScale summary={summary} />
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

/** The percentile on a labelled scale, crowded ends marked. */
function PercentileScale({ summary }: { summary: PositioningSummary }) {
  return (
    <div className={styles.scale}>
      <PercentileTrack summary={summary} />
      <div className={styles.scaleLabels} aria-hidden="true">
        <span>Most short</span>
        <span>Most long</span>
      </div>
    </div>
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
    <div className={styles.split}>
      <div className={styles.list}>
        {FUTURES_GROUPS.map((group) => (
          <div key={group.title} className={styles.listGroup}>
            <span className={styles.listTitle}>Group</span>
            <ul className={styles.rows}>
              {group.markets.map((market) => (
                <li key={market} className={styles.row}>
                  <span className={styles.rowName}>
                    <SampleCircle size={20} />
                    <span className={styles.rowLabel}>Market name</span>
                  </span>
                  <span className={styles.rowTrack}>
                    <TrackSample look="percentile" />
                  </span>
                  <span className={styles.rowFigure}>Leaning</span>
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
            <Badge>Leaning</Badge>
          </div>
        </div>
        <StatsSample look="pairs" />
        <div className={styles.scale}>
          <TrackSample look="percentile" />
          <div className={styles.scaleLabels}>
            <span>Most short</span>
            <span>Most long</span>
          </div>
        </div>
        <GroupChartSample />
      </div>
    </div>
  );
}
