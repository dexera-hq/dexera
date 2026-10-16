"use client";

import { type PortfolioView } from "./analytics";
import styles from "./analytics.module.css";
import { pnlTone } from "./colors";
import { percent, signedMoney } from "./model";

export function TradeStatistics({ view }: { view: PortfolioView }) {
  const stats = view.stats;
  const items = [
    [
      "Profit factor",
      stats.profitFactor === null
        ? stats.count
          ? "No losses"
          : "—"
        : stats.profitFactor.toFixed(2),
    ],
    [
      "Avg. trade",
      stats.averageCents === null ? "—" : signedMoney(stats.averageCents),
      pnlTone(stats.averageCents),
    ],
    [
      "Average win",
      view.averageWinCents === null ? "No wins" : signedMoney(view.averageWinCents),
      pnlTone(view.averageWinCents),
    ],
    [
      "Average loss",
      view.averageLossCents === null ? "No losses" : signedMoney(view.averageLossCents),
      pnlTone(view.averageLossCents),
    ],
    ["Avg. win / loss", stats.payoff === null ? "—" : `${stats.payoff.toFixed(2)}×`],
    [
      "Avg. holding time",
      stats.holdingDays === null ? "—" : `${stats.holdingDays.toFixed(1)} days`,
    ],
    [
      "Best trade",
      stats.bestCents === null ? "—" : signedMoney(stats.bestCents),
      pnlTone(stats.bestCents),
    ],
    [
      "Worst trade",
      stats.worstCents === null ? "—" : signedMoney(stats.worstCents),
      pnlTone(stats.worstCents),
    ],
  ];
  return (
    <section className={styles.panel} aria-labelledby="statistics-heading">
      <h2 id="statistics-heading">Closed trade stats</h2>
      <div className={styles.winRate}>
        <span>Win rate</span>
        <strong>{view.winRate === null ? "Not available" : percent(view.winRate)}</strong>
        <span>
          <span data-pnl={view.wins ? "positive" : "neutral"}>{view.wins} wins</span> ·{" "}
          <span data-pnl={view.losses ? "negative" : "neutral"}>{view.losses} losses</span> ·{" "}
          {view.closed.length - view.wins - view.losses} flat
        </span>
      </div>
      <dl className={styles.stats}>
        {items.map(([label, value, tone]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd data-pnl={tone}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
