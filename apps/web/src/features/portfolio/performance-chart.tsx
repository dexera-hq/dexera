"use client";

import * as Tabs from "@radix-ui/react-tabs";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatedCounter } from "@/components/arc/animated-counter/animated-counter";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { LineChart } from "@/components/arc/line-chart/line-chart";
import { DAY_MS } from "@/lib/time";
import { ChangeIndicator } from "./change-indicator";
import { pnlColor } from "./colors";
import { compactMoney, dayLabel, fullDate, money, type PortfolioView, percent } from "./model";
import styles from "./performance.module.css";

type Point = PortfolioView["curve"][number];
type Metric = "equity" | "pnl" | "realized" | "drawdown";

/** A metric of the curve: its name and its value at a point, absent where it is not known. */
const METRICS: readonly { key: Metric; label: string; at: (point: Point) => number | null }[] = [
  { key: "equity", label: "Equity", at: (point) => point.equityCents },
  { key: "pnl", label: "P&L", at: (point) => point.pnlCents },
  { key: "realized", label: "Realized P&L", at: (point) => point.realizedCents },
  { key: "drawdown", label: "Drawdown", at: (point) => point.drawdownPct },
];

export function PerformanceChart({ view }: { view: PortfolioView }) {
  const [chosen, setMetric] = useState<Metric>("equity");
  const [compact, setCompact] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const id = useId();
  const reduce = useReducedMotion();
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setCompact(entry!.contentRect.width < 460));
    observer.observe(panel.current!);
    return () => observer.disconnect();
  }, []);
  const known = ({ at }: (typeof METRICS)[number]) =>
    view.curve.every((point) => at(point) !== null);
  const selected = METRICS.find((item) => item.key === chosen && known(item)) ?? METRICS[0]!;
  const metric = selected.key;
  const drawdown = metric === "drawdown";
  const latest = view.current;
  const chartColor =
    metric === "equity"
      ? "var(--portfolio-value)"
      : drawdown
        ? (view.maxDrawdownPct ?? 0) < 0
          ? "var(--portfolio-loss)"
          : "var(--foreground)"
        : pnlColor(selected.at(latest) ?? 0);
  const days = Math.round((latest.atMs - view.start.atMs) / DAY_MS);
  const chartData = useMemo(
    () =>
      view.curve.map((point) => ({
        key: point.date,
        label: `${fullDate(point.date)} · UTC`,
        axisLabel: dayLabel(point.date),
        values: { [metric]: selected.at(point) ?? undefined },
      })),
    [view, metric, selected],
  );
  return (
    <section ref={panel} className={styles.panel} aria-labelledby={`${id}-heading`}>
      <header className={styles.header}>
        <div>
          <h2 id={`${id}-heading`}>Performance</h2>
          <p className={styles.range}>
            Last {days} {days === 1 ? "day" : "days"}
          </p>
        </div>
      </header>
      <LayoutGroup id={id}>
        <Tabs.Root value={metric} onValueChange={(value) => setMetric(value as Metric)}>
          <Tabs.List aria-label="Chart metric" className={styles.metrics}>
            {METRICS.map((item) => {
              const value = item.at(latest);
              const isDrawdown = item.key === "drawdown";
              return (
                <Tabs.Trigger
                  key={item.key}
                  value={item.key}
                  className={styles.metric}
                  disabled={!known(item)}
                  aria-label={item.label}
                  aria-describedby={`${id}-${item.key}-value`}
                >
                  <span className={styles.label}>{item.label}</span>
                  <span className={styles.summary} id={`${id}-${item.key}-value`}>
                    <span>
                      {value === null ? (
                        <span title="Not available for this period">N/A</span>
                      ) : (
                        <AnimatedCounter
                          value={isDrawdown ? Math.abs(value) : Math.abs(value) / 100}
                          prefix={
                            isDrawdown
                              ? value < 0
                                ? "−"
                                : ""
                              : `${value < 0 ? "−" : value > 0 && item.key !== "equity" ? "+" : ""}$`
                          }
                          suffix={isDrawdown ? "%" : ""}
                          decimals={2}
                        />
                      )}
                    </span>
                    {item.key === "equity" && view.changePct !== null && (
                      <span className={styles.detail} data-testid="period-change">
                        <ChangeIndicator percent={view.changePct} />
                      </span>
                    )}
                  </span>
                  {metric === item.key && (
                    <motion.span
                      className={styles.indicator}
                      layoutId="performance-metric"
                      transition={reduce ? { duration: 0 } : motionTokens.spring.smooth}
                      aria-hidden="true"
                    />
                  )}
                </Tabs.Trigger>
              );
            })}
          </Tabs.List>
          <Tabs.Content value={metric} className={styles.chartContent}>
            <LineChart
              className={styles.chart}
              data={chartData}
              series={[{ key: metric, label: selected.label, color: chartColor, area: true }]}
              label={`Portfolio ${selected.label.toLowerCase()}`}
              height={compact ? 168 : 240}
              includeZero={metric !== "equity"}
              curve={metric === "realized" ? "step" : "smooth"}
              legend={false}
              yAxisSide="left"
              renderTooltip={(datum) => (
                <div className={styles.readout} data-testid="performance-tooltip">
                  <p className={styles.readoutDate}>{dayLabel(datum.key)}</p>
                  <p className={styles.readoutValue}>
                    {(drawdown ? percent : money)(datum.values[metric]!)}
                  </p>
                </div>
              )}
              formatValue={drawdown ? percent : money}
              formatTick={drawdown ? (value) => `${value.toFixed(1)}%` : compactMoney}
            />
          </Tabs.Content>
        </Tabs.Root>
      </LayoutGroup>
    </section>
  );
}
