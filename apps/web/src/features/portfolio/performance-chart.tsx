"use client";

import * as Tabs from "@radix-ui/react-tabs";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatedCounter } from "@/components/arc/animated-counter/animated-counter";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { LineChart } from "@/components/arc/line-chart/line-chart";
import type { PortfolioView } from "./analytics";
import { ChangeIndicator } from "./change-indicator";
import { pnlColor } from "./colors";
import { compactMoney, dayLabel, money, percent } from "./model";
import {
  type PerformanceCurve,
  type PerformanceMetric,
  performanceChanges,
  performanceValue,
} from "./performance";
import styles from "./performance.module.css";

const METRICS = [
  { key: "equity", label: "Equity", chartLabel: "Equity" },
  { key: "realized", label: "Realized P&L", chartLabel: "Realized P&L" },
  { key: "unrealized", label: "Unrealized P&L", chartLabel: "Unrealized P&L" },
  { key: "drawdown", label: "Drawdown", chartLabel: "Drawdown" },
] as const;

export function PerformanceChart({
  view,
  previous,
}: {
  view: PortfolioView;
  previous: PerformanceCurve | null;
}) {
  const [metric, setMetric] = useState<PerformanceMetric>("equity");
  const [compare, setCompare] = useState(false);
  const [compact, setCompact] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const id = useId();
  const reduce = useReducedMotion();
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setCompact(entry!.contentRect.width < 460));
    observer.observe(panel.current!);
    return () => observer.disconnect();
  }, []);
  const comparing = compare && previous !== null;
  const drawdown = metric === "drawdown";
  const selected = METRICS.find((item) => item.key === metric)!;
  const latest = view.curve.at(-1)!;
  const chartColor =
    metric === "equity"
      ? "var(--portfolio-value)"
      : drawdown
        ? view.maxDrawdownPct < 0
          ? "var(--portfolio-loss)"
          : "var(--foreground)"
        : pnlColor(performanceValue(latest, view.curve[0]!, metric));
  const changes = performanceChanges(view, previous);
  const days = Math.max(0, view.curve.length - 1);
  const chartData = useMemo(
    () =>
      view.curve.map((point, index) => {
        const prior = comparing ? previous[index]! : null;
        return {
          key: point.date,
          label: `${dayLabel(point.date)}, 2026 · UTC${prior ? ` · Previous: ${dayLabel(prior.date)}, 2026` : ""}`,
          axisLabel: dayLabel(point.date),
          values: {
            [metric]: performanceValue(point, view.curve[0]!, metric),
            previous: prior ? performanceValue(prior, previous![0]!, metric) : undefined,
          },
        };
      }),
    [view, metric, comparing, previous],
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
        <Checkbox
          label="Compare"
          checked={comparing}
          onCheckedChange={(checked) => setCompare(checked === true)}
          disabled={!previous}
          description={!previous ? "No previous period" : undefined}
        />
      </header>
      <LayoutGroup id={id}>
        <Tabs.Root value={metric} onValueChange={(value) => setMetric(value as PerformanceMetric)}>
          <Tabs.List aria-label="Chart metric" className={styles.metrics}>
            {METRICS.map((item) => {
              const value = performanceValue(latest, view.curve[0]!, item.key);
              const isDrawdown = item.key === "drawdown";
              return (
                <Tabs.Trigger
                  key={item.key}
                  value={item.key}
                  className={styles.metric}
                  aria-label={item.label}
                  aria-describedby={`${id}-${item.key}-value`}
                >
                  <span className={styles.label}>{item.label}</span>
                  <span className={styles.summary} id={`${id}-${item.key}-value`}>
                    <span>
                      <AnimatedCounter
                        value={isDrawdown ? value : Math.abs(value) / 100}
                        prefix={
                          isDrawdown
                            ? ""
                            : `${value < 0 ? "−" : value > 0 && item.key !== "equity" ? "+" : ""}$`
                        }
                        suffix={isDrawdown ? "%" : ""}
                        decimals={2}
                      />
                    </span>
                    <span
                      className={styles.detail}
                      data-testid={item.key === "equity" ? "period-change" : undefined}
                    >
                      <ChangeIndicator value={changes[item.key]} points={isDrawdown} />
                    </span>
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
              series={[
                { key: metric, label: selected.chartLabel, color: chartColor, area: true },
                ...(comparing
                  ? [
                      {
                        key: "previous",
                        label: "Previous period",
                        color: "var(--portfolio-reference)",
                        dashed: true,
                        area: false,
                      },
                    ]
                  : []),
              ]}
              label={`Portfolio ${selected.chartLabel.toLowerCase()}`}
              height={compact ? 168 : 240}
              includeZero={metric !== "equity"}
              curve={metric === "realized" ? "step" : "smooth"}
              legend={false}
              yAxisSide="left"
              renderTooltip={(datum, index) => (
                <div className={styles.readout} data-testid="performance-tooltip">
                  <p className={styles.readoutDate}>{dayLabel(datum.key)}</p>
                  <p className={styles.readoutValue}>
                    {(drawdown ? percent : money)(datum.values[metric]!)}
                  </p>
                  {comparing && (
                    <p className={styles.readoutPrevious}>
                      {index > 0
                        ? (drawdown ? percent : money)(chartData[index - 1]!.values[metric]!)
                        : "N/A"}{" "}
                      previous
                    </p>
                  )}
                </div>
              )}
              formatValue={drawdown ? percent : money}
              formatTick={drawdown ? (value) => `${value.toFixed(1)}%` : compactMoney}
            />
            <div className={styles.legend} aria-label="Chart periods">
              <span>
                <i style={{ borderColor: chartColor }} aria-hidden="true" />
                {dayLabel(view.start.date)} to {dayLabel(view.current.date)}
              </span>
              {comparing && (
                <span>
                  <i className={styles.previous} aria-hidden="true" />
                  {dayLabel(previous[0]!.date)} to {dayLabel(previous.at(-1)!.date)}
                </span>
              )}
            </div>
          </Tabs.Content>
        </Tabs.Root>
      </LayoutGroup>
    </section>
  );
}
