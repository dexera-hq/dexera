"use client";

import { exposure, type PortfolioView, tradeStats } from "./analytics";
import styles from "./analytics.module.css";
import { pnlTone } from "./colors";
import { dayLabel, money, percent, signedMoney } from "./model";

export function TradeStatistics({ view }: { view: PortfolioView }) {
  const stats = tradeStats(view.closed);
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

export function Exposure({ view }: { view: PortfolioView }) {
  const value = exposure(view);
  return (
    <section className={styles.panel} aria-labelledby="exposure-heading">
      <div className={styles.header}>
        <h2 id="exposure-heading">Open exposure</h2>
        <span className={styles.meta}>{dayLabel(view.current.date)}, 2026 · Notional USD</span>
      </div>
      <div className={styles.exposureLayout}>
        <div>
          <dl className={styles.exposureStats}>
            {[
              ["Gross notional", money(value.grossCents)],
              ["Net notional", signedMoney(value.netCents)],
              ["Long", money(value.longCents), "long"],
              ["Short", money(value.shortCents), "short"],
            ].map(([label, amount, side]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd data-side={side}>{amount}</dd>
              </div>
            ))}
          </dl>
          <div className={styles.exposureBar} aria-hidden="true">
            <span
              style={{
                width: `${value.grossCents ? (value.longCents / value.grossCents) * 100 : 0}%`,
              }}
            />
            <span
              style={{
                width: `${value.grossCents ? (value.shortCents / value.grossCents) * 100 : 0}%`,
              }}
            />
          </div>
        </div>
        <table className={styles.table}>
          <caption className={styles.srOnly}>Exposure by asset</caption>
          <thead>
            <tr>
              <th scope="col">Asset</th>
              <th scope="col">Notional</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {value.assets.map((asset) => (
              <tr key={asset.asset}>
                <th scope="row">{asset.asset}</th>
                <td>{money(asset.notionalCents)}</td>
                <td>{value.grossCents ? percent(asset.share) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
