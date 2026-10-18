"use client";

import { AnimatedCounter } from "@/components/arc/animated-counter/animated-counter";
import { DonutChart } from "@/components/arc/donut-chart/donut-chart";
import { type PortfolioView } from "./analytics";
import panels from "./analytics.module.css";
import { pnlTone } from "./colors";
import { signedMoney } from "./model";
import styles from "./trade-statistics.module.css";

function MoneyCounter({ cents, empty = "N/A" }: { cents: number | null; empty?: string }) {
  return cents === null ? (
    <span className={styles.unavailable}>{empty}</span>
  ) : (
    <AnimatedCounter
      value={Math.abs(cents) / 100}
      prefix={cents > 0 ? "+$" : cents < 0 ? "-$" : "$"}
      decimals={2}
    />
  );
}

export function TradeStatistics({ view }: { view: PortfolioView }) {
  const stats = view.stats;
  const outcomes = [
    { key: "wins", label: "Wins", value: view.wins, color: "var(--portfolio-gain)" },
    { key: "losses", label: "Losses", value: view.losses, color: "var(--portfolio-loss)" },
    {
      key: "flat",
      label: "Flat",
      value: stats.count - view.wins - view.losses,
      color: "var(--text-muted)",
    },
  ];
  const details = [
    [
      "Best trade",
      stats.bestCents === null ? "N/A" : signedMoney(stats.bestCents),
      pnlTone(stats.bestCents),
    ],
    [
      "Worst trade",
      stats.worstCents === null ? "N/A" : signedMoney(stats.worstCents),
      pnlTone(stats.worstCents),
    ],
    [
      "Avg. holding time",
      stats.holdingDays === null ? "N/A" : `${stats.holdingDays.toFixed(1)} days`,
    ],
  ];
  return (
    <section className={`${panels.panel} ${styles.panel}`} aria-labelledby="statistics-heading">
      <h2 id="statistics-heading">Closed trade stats</h2>
      <div className={styles.body}>
        <div className={styles.outcomes}>
          <DonutChart
            className={styles.chart}
            data={outcomes}
            label="Closed trade outcomes"
            unit="trades"
            totalLabel="Closed"
            groupBelow={0}
            maxSegments={3}
            legendAction="select"
            emptyLabel="No trades"
          />
        </div>
        <div className={styles.readouts}>
          <dl className={styles.metrics}>
            <div>
              <dt>Win rate</dt>
              <dd>
                {view.winRate === null ? (
                  <span className={styles.unavailable}>Not available</span>
                ) : (
                  <AnimatedCounter value={view.winRate} decimals={2} suffix="%" />
                )}
              </dd>
            </div>
            <div>
              <dt>Profit factor</dt>
              <dd>
                {stats.profitFactor === null ? (
                  <span className={styles.unavailable}>{stats.count ? "No losses" : "N/A"}</span>
                ) : (
                  <AnimatedCounter value={stats.profitFactor} decimals={2} />
                )}
              </dd>
            </div>
            <div>
              <dt>Avg. trade</dt>
              <dd data-pnl={pnlTone(stats.averageCents)}>
                <MoneyCounter cents={stats.averageCents} />
              </dd>
            </div>
            <div>
              <dt>Avg. win / loss</dt>
              <dd>
                {stats.payoff === null ? (
                  <span className={styles.unavailable}>N/A</span>
                ) : (
                  <AnimatedCounter value={stats.payoff} decimals={2} suffix="×" />
                )}
              </dd>
            </div>
          </dl>
          <dl className={styles.averages}>
            <div>
              <dt>Average win</dt>
              <dd data-pnl={pnlTone(view.averageWinCents)}>
                <MoneyCounter cents={view.averageWinCents} empty="No wins" />
              </dd>
            </div>
            <div>
              <dt>Average loss</dt>
              <dd data-pnl={pnlTone(view.averageLossCents)}>
                <MoneyCounter cents={view.averageLossCents} empty="No losses" />
              </dd>
            </div>
          </dl>
          <dl className={styles.details}>
            {details.map(([label, value, tone]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd data-pnl={tone}>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
