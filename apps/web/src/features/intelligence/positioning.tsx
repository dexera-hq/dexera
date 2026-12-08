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
import { useFetched } from "@/lib/use-fetched";
import { fetchPositioning, fetchPositioningHistory } from "./api";
import styles from "./context.module.css";
import { NetLine, PercentileTrack } from "./context-charts";
import { ContextEmpty } from "./context-empty";
import {
  CROWDING_LABELS,
  CROWDING_SIDE,
  contracts,
  FUTURES_GROUPS,
  FUTURES_LABELS,
  GROUP_LABELS,
  ordinal,
  signOf,
} from "./context-labels";

const date = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const fullDate = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "Rising 3 weeks", "Falling 1 week", "Flat". */
function streakText(streak: number) {
  if (streak === 0) return "Flat";
  const weeks = Math.abs(streak);
  return `${streak > 0 ? "Rising" : "Falling"} ${weeks} ${weeks === 1 ? "week" : "weeks"}`;
}

/** "82nd percentile of 3 years". */
const percentileText = (summary: PositioningSummary) =>
  `${ordinal(summary.percentile)} percentile of ${summary.weeks >= 150 ? "3 years" : `${summary.weeks} weeks`}`;

/** Positioning: where large speculators stand in the futures markets Dexera follows, against
 *  their last three years, with one market's weeks beside the list. */
export function PositioningPanel({
  market,
  onMarket,
}: {
  market: CotMarket;
  onMarket: (market: CotMarket) => void;
}) {
  const overview = useFetched(fetchPositioning, "We couldn't load positioning. Try again.");
  return (
    <>
      <div className={styles.toolbar}>
        <p className={styles.lede}>
          Where large speculators stand in futures, against their last three years. Updated weekly.
        </p>
        {overview.state.kind === "ready" && overview.state.data.markets[0] ? (
          <p className={styles.asOf}>
            Week to {fullDate.format(overview.state.data.markets[0].report_date_ms)}
          </p>
        ) : null}
      </div>
      <FetchedView
        state={overview.state}
        label="Loading positioning"
        sample={<PositioningSample />}
        onRetry={overview.reload}
      >
        {(data) => <PositioningBoard overview={data} market={market} onMarket={onMarket} />}
      </FetchedView>
    </>
  );
}

function PositioningBoard({
  overview,
  market,
  onMarket,
}: {
  overview: PositioningOverview;
  market: CotMarket;
  onMarket: (market: CotMarket) => void;
}) {
  const byMarket = new Map(overview.markets.map((summary) => [summary.market, summary]));
  if (byMarket.size === 0)
    return (
      <ContextEmpty
        title="No positioning yet"
        description="The first weekly report shows up here once it is read."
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
      <PositioningDetail key={chosen.market} summary={chosen} />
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
        <PercentileTrack value={summary.percentile} label={percentileText(summary)} />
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

/** One market: its figures, then every group's net week by week. */
function PositioningDetail({ summary }: { summary: PositioningSummary }) {
  const history = useFetched(
    (signal) => fetchPositioningHistory(summary.market, signal),
    "We couldn't load this market's weeks. Try again.",
  );
  const name = FUTURES_LABELS[summary.market];
  const speculators = GROUP_LABELS[summary.speculators];
  return (
    <section className={styles.detail} aria-label={`${name} positioning`}>
      <header className={styles.detailHead}>
        <div className={styles.detailName}>
          {summary.instrument ? <MarketLogo market={summary.instrument} size={28} /> : null}
          <h2 className={styles.detailTitle}>{name}</h2>
          <Badge
            tone={
              summary.crowding.startsWith("crowded")
                ? "warning"
                : summary.crowding === "neutral"
                  ? "neutral"
                  : "info"
            }
          >
            {CROWDING_LABELS[summary.crowding]}
          </Badge>
          {summary.stale ? <Badge tone="danger">Out of date</Badge> : null}
        </div>
        <p className={styles.detailNote}>
          {speculators} as the speculators. Week to {fullDate.format(summary.report_date_ms)}.
        </p>
      </header>
      <dl className={styles.stats}>
        <Stat
          label="Speculators' net"
          value={contracts(summary.net)}
          note={`${summary.net_share.toFixed(1)}% of open interest`}
          direction={signOf(summary.net)}
        />
        <Stat
          label="Last week"
          value={summary.net_change == null ? "No change yet" : contracts(summary.net_change, true)}
          note={streakText(summary.streak)}
          direction={signOf(summary.net_change)}
        />
        <Stat
          label="Against 3 years"
          value={`${ordinal(summary.percentile)} percentile`}
          note={`${summary.z_score >= 0 ? "+" : "-"}${Math.abs(summary.z_score).toFixed(1)} σ from the average`}
        />
        <Stat
          label="Open interest"
          value={contracts(summary.open_interest)}
          note={
            summary.open_interest_change == null
              ? "Contracts"
              : `${contracts(summary.open_interest_change, true)} on the week`
          }
        />
      </dl>
      <PercentileScale summary={summary} />
      <FetchedView
        state={history.state}
        label="Loading weeks"
        sample={<div className={styles.chartSample} skullet-block="" />}
        onRetry={history.reload}
      >
        {(data) =>
          data && data.weeks.length > 1 ? (
            <GroupChart history={data} />
          ) : (
            <p className={styles.detailNote}>Weeks show up here as reports are read.</p>
          )
        }
      </FetchedView>
    </section>
  );
}

function Stat({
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

/** The percentile on a labelled scale, crowded ends marked. */
function PercentileScale({ summary }: { summary: PositioningSummary }) {
  return (
    <div className={styles.scale}>
      <PercentileTrack value={summary.percentile} label={percentileText(summary)} />
      <div className={styles.scaleLabels} aria-hidden="true">
        <span>Most short</span>
        <span>Most long</span>
      </div>
    </div>
  );
}

const GROUP_COLORS = [
  "var(--series-1)",
  "var(--series-2)",
  "var(--series-3)",
  "var(--series-4)",
  "color-mix(in oklab, var(--foreground) 40%, var(--surface))",
];

/** Every group's net, week by week, the speculators first and the others to switch on. */
function GroupChart({ history }: { history: PositioningHistory }) {
  const { series, data, hidden } = useMemo(() => {
    const speculators = history.summary.speculators;
    const order = [speculators, ...history.groups.filter((group) => group !== speculators)];
    const series: LineChartSeries[] = order.map((group, index) => ({
      key: group,
      label: GROUP_LABELS[group],
      color: GROUP_COLORS[index] ?? GROUP_COLORS[4],
      area: index === 0,
    }));
    const data = history.weeks.map((week) => ({
      key: String(week.report_date_ms),
      label: fullDate.format(week.report_date_ms),
      axisLabel: date.format(week.report_date_ms),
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
        formatValue={(value) => contracts(value)}
      />
    </div>
  );
}

/** Fixed filler with the board's layout. */
function PositioningSample() {
  return (
    <div className={styles.split}>
      <div className={styles.list}>
        <ul className={styles.rows}>
          {Array.from({ length: 8 }, (_, row) => (
            <li key={row} className={styles.row}>
              <span className={styles.rowName}>
                <SampleCircle size={20} />
                <span className={styles.rowLabel}>Market name</span>
              </span>
              <span className={styles.rowTrack} skullet-block="" />
              <span className={styles.rowFigure}>Leaning</span>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.detail}>
        <span className={styles.detailTitle}>Market</span>
        <div className={styles.chartSample} skullet-block="" />
      </div>
    </div>
  );
}
