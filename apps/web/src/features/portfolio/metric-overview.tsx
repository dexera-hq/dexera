"use client";

import { MetricCard } from "@/components/arc/metric-card/metric-card";
import { Sparkline } from "@/components/arc/sparkline/sparkline";
import type { PortfolioView } from "./analytics";
import styles from "./analytics.module.css";
import { dayLabel } from "./model";

const LABELS = {
  equity: "Portfolio value",
  realized: "Realized P&L",
  unrealized: "Unrealized P&L",
};

export function MetricOverview({ view }: { view: PortfolioView }) {
  const values = {
    equity: view.current.equityCents,
    realized: view.realizedCents,
    unrealized: view.current.unrealizedCents,
  };
  const contexts = {
    equity: `${dayLabel(view.current.date)}, 2026 · UTC`,
    realized: `${view.closed.length} trades · net of fees`,
    unrealized: `${view.positions.length} open positions`,
  };
  const curves = {
    equity: view.curve.map((point) => point.equityCents),
    realized: view.curve.map((point) => point.realizedCents - view.start.realizedCents),
    unrealized: view.curve.map((point) => point.unrealizedCents),
  };
  return (
    <section className={styles.metrics} aria-label="Portfolio metrics">
      {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map((key) => (
        <div key={key} className={styles.metric}>
          <MetricCard
            label={LABELS[key]}
            value={Math.abs(values[key]) / 100}
            decimals={2}
            prefix={values[key] < 0 ? "−$" : key !== "equity" && values[key] > 0 ? "+$" : "$"}
            context={contexts[key]}
          />
          <div className={styles.spark} aria-hidden="true">
            <Sparkline label={LABELS[key]} data={curves[key]} height={38} interactive={false} />
          </div>
        </div>
      ))}
    </section>
  );
}
