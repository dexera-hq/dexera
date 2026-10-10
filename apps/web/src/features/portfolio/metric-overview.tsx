"use client";

import { ArrowLeft01Icon, ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { LineChart } from "@/components/arc/line-chart/line-chart";
import { MetricCard } from "@/components/arc/metric-card/metric-card";
import { motionTokens } from "@/components/arc/motion-tokens";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Sparkline } from "@/components/arc/sparkline/sparkline";
import { type BreakdownDimension, type PortfolioView, resultBreakdown } from "./analytics";
import styles from "./analytics.module.css";
import { ASSETS, dayLabel, money, signedMoney } from "./model";

export type Metric = "equity" | "realized" | "unrealized";
const LABELS = {
  equity: "Portfolio value",
  realized: "Realized P&L",
  unrealized: "Unrealized P&L",
};
const DIMENSIONS = [
  { value: "asset", label: "Asset" },
  { value: "side", label: "Side" },
];

export function MetricOverview({
  view,
  selected,
  onSelect,
}: {
  view: PortfolioView;
  selected: Metric | null;
  onSelect: (metric: Metric | null) => void;
}) {
  const [dimension, setDimension] = useState<BreakdownDimension>("asset");
  const triggers = useRef<Partial<Record<Metric, HTMLButtonElement | null>>>({});
  const close = useRef<HTMLButtonElement>(null);
  const previous = useRef<Metric | null>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (selected) close.current?.focus();
    else if (previous.current) triggers.current[previous.current]?.focus();
    previous.current = selected;
  }, [selected]);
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
  const curve = view.curve.map((point) => ({
    key: point.date,
    label: `${dayLabel(point.date)}, 2026 · UTC`,
    axisLabel: dayLabel(point.date),
    values: {
      equity: point.equityCents,
      realized: point.realizedCents - view.start.realizedCents,
      unrealized: point.unrealizedCents,
    },
  }));
  const realized = resultBreakdown(view.closed, dimension);
  const groups = dimension === "asset" ? ASSETS : (["long", "short"] as const);
  const breakdown =
    selected === "equity"
      ? [
          { label: "Cash balance", count: null, value: view.current.cashCents },
          {
            label: "Unrealized P&L",
            count: view.positions.length,
            value: view.current.unrealizedCents,
          },
        ]
      : selected === "realized"
        ? realized.map((row) => ({ label: row.label, count: row.count, value: row.realizedCents }))
        : groups.map((key) => {
            const positions = view.positions.filter((position) => position[dimension] === key);
            return {
              label: key === "long" ? "Long" : key === "short" ? "Short" : key,
              count: positions.length,
              value: positions.reduce((sum, position) => sum + position.unrealizedCents, 0),
            };
          });
  if (selected)
    return (
      <motion.section
        className={styles.panel}
        aria-label={`${LABELS[selected]} details`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reduce ? 0 : motionTokens.duration.fast }}
        onKeyDownCapture={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onSelect(null);
          }
        }}
      >
        <div className={styles.header}>
          <div>
            <h2>{LABELS[selected]}</h2>
            <p>{contexts[selected]}</p>
          </div>
          <Button ref={close} variant="ghost" onClick={() => onSelect(null)}>
            <HugeiconsIcon icon={ArrowLeft01Icon} size={16} />
            Back to overview
          </Button>
        </div>
        <p className={styles.total}>
          {selected === "equity" ? money(values[selected]) : signedMoney(values[selected])}
        </p>
        <div className={styles.drilldown}>
          <LineChart
            data={curve}
            series={[
              { key: selected, label: LABELS[selected], color: "var(--foreground)", area: true },
            ]}
            label={`${LABELS[selected]} history`}
            height={232}
            includeZero={selected !== "equity"}
            curve="linear"
            legend={false}
            formatValue={money}
            formatTick={compactMoney}
          />
          <div className={styles.breakdown}>
            <div className={styles.header}>
              <h3>Breakdown</h3>
              {selected !== "equity" && (
                <SegmentedControl
                  label="Metric breakdown"
                  options={DIMENSIONS}
                  value={dimension}
                  onValueChange={(value) => setDimension(value as BreakdownDimension)}
                />
              )}
            </div>
            <table className={styles.table}>
              <caption className={styles.srOnly}>{LABELS[selected]} breakdown</caption>
              <thead>
                <tr>
                  <th scope="col">
                    {selected === "equity" ? "Balance" : dimension === "asset" ? "Asset" : "Side"}
                  </th>
                  <th scope="col">
                    {selected === "unrealized"
                      ? "Positions"
                      : selected === "realized"
                        ? "Trades"
                        : ""}
                  </th>
                  <th scope="col">USD</th>
                </tr>
              </thead>
              <tbody>
                {breakdown.map((row) => (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    <td>{selected === "equity" ? "" : row.count}</td>
                    <td>{money(row.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </motion.section>
    );
  return (
    <section className={styles.metrics} aria-label="Portfolio metrics">
      {(Object.keys(LABELS) as Metric[]).map((key) => (
        <div key={key} className={styles.metric}>
          <MetricCard
            label={LABELS[key]}
            value={Math.abs(values[key]) / 100}
            decimals={2}
            prefix={values[key] < 0 ? "−$" : key !== "equity" && values[key] > 0 ? "+$" : "$"}
            context={contexts[key]}
          />
          <div className={styles.spark} aria-hidden="true">
            <Sparkline
              label={LABELS[key]}
              data={curve.map((point) => point.values[key])}
              height={38}
              interactive={false}
            />
          </div>
          <HugeiconsIcon
            icon={ArrowUpRight01Icon}
            size={16}
            className={styles.openIcon}
            aria-hidden="true"
          />
          <button
            type="button"
            className={styles.metricTrigger}
            aria-label={`Explore ${LABELS[key]}`}
            ref={(node) => {
              triggers.current[key] = node;
            }}
            onClick={() => onSelect(key)}
          />
        </div>
      ))}
    </section>
  );
}

export const compactMoney = (cents: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(cents / 100);
