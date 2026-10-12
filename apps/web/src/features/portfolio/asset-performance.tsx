"use client";

import { ArrowUpRight01Icon, MinusSignIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { motion, useReducedMotion } from "motion/react";
import {
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatedCounter } from "@/components/arc/animated-counter/animated-counter";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { LineChart } from "@/components/arc/line-chart/line-chart";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Switch } from "@/components/arc/switch/switch";
import { assetCurves, type PortfolioView } from "./analytics";
import styles from "./asset-performance.module.css";
import { assetChange, assetDomain, visibleAssets } from "./asset-performance-data";
import { ChangeIndicator } from "./change-indicator";
import { pnlColor, pnlTone } from "./colors";
import { compactMoney, dayLabel, percent, signedMoney } from "./model";
import controls from "./view-controls.module.css";

const SORTS = [
  { value: "pnl", label: "P&L" },
  { value: "change", label: "Change %" },
  { value: "name", label: "Name" },
];
const SCALES = [
  { value: "shared", label: "Shared scale" },
  { value: "independent", label: "Independent" },
];
function Amount({ cents }: { cents: number }) {
  return (
    <AnimatedCounter
      value={Math.abs(cents) / 100}
      prefix={cents < 0 ? "−$" : cents > 0 ? "+$" : "$"}
      decimals={2}
    />
  );
}

export function AssetPerformance({
  view,
  previous,
  onFilter,
}: {
  view: PortfolioView;
  previous: Map<string, number> | null;
  onFilter: (asset: string) => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const [plotHeight, setPlotHeight] = useState(104);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const width = entry!.contentRect.width;
      setPlotHeight(width < 400 ? 76 : width < 640 ? 92 : 104);
    });
    observer.observe(panel.current!);
    return () => observer.disconnect();
  }, []);
  const [scale, setScale] = useState("independent");
  const [sort, setSort] = useState("pnl");
  const [dim, setDim] = useState(true);
  const [hoveredAsset, setHoveredAsset] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ date: string; index: number } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const reduce = !!useReducedMotion();
  const id = useId();
  const all = useMemo(() => assetCurves(view), [view]);
  const chosen = visibleAssets(all);
  const hovered = hoveredAsset && chosen.includes(hoveredAsset) ? hoveredAsset : null;
  const series = all
    .filter((s) => chosen.includes(s.asset))
    .map((s) => ({
      ...s,
      change: assetChange(s.values, previous ? (previous.get(s.asset) ?? 0) : null),
    }))
    .sort(
      (a, b) =>
        (sort === "name"
          ? a.asset.localeCompare(b.asset)
          : sort === "change"
            ? a.change.percent === null
              ? b.change.percent === null
                ? 0
                : 1
              : b.change.percent === null
                ? -1
                : b.change.percent - a.change.percent
            : b.realizedCents - a.realizedCents) || a.asset.localeCompare(b.asset),
    );
  const last = view.curve.length - 1;
  const active = cursor !== null && view.curve[cursor.index]?.date === cursor.date;
  const index = active ? cursor.index : last;
  const date = view.curve[index]!.date;
  const total = useMemo(
    () => view.curve.map((_, at) => all.reduce((sum, s) => sum + s.values[at]!, 0)),
    [view.curve, all],
  );
  const shared = assetDomain(series.flatMap((s) => s.values));
  const ghost = assetDomain(total);
  const select = (next: number, announce = false) => {
    const at = Math.max(0, Math.min(last, next));
    const nextDate = view.curve[at]!.date;
    setCursor((old) =>
      old?.index === at && old.date === nextDate ? old : { index: at, date: nextDate },
    );
    if (announce) {
      const highest = [...series].sort((a, b) => b.values[at]! - a.values[at]!)[0];
      setAnnouncement(
        `${dayLabel(nextDate)}. Total ${signedMoney(total[at]!)}.${highest ? ` Highest: ${highest.asset} ${signedMoney(highest.values[at]!)}` : ""}`,
      );
    }
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    setHoveredAsset(null);
    if (event.key === "Escape") {
      event.preventDefault();
      setCursor(null);
      setAnnouncement("Latest values.");
      return;
    }
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? last
          : event.key === "ArrowLeft"
            ? index - 1
            : event.key === "ArrowRight"
              ? index + 1
              : event.key === "PageUp"
                ? index + 7
                : event.key === "PageDown"
                  ? index - 7
                  : null;
    if (next !== null) {
      event.preventDefault();
      select(next, true);
    }
  };
  return (
    <section ref={panel} className={styles.panel} aria-labelledby={`${id}-heading`}>
      <header className={styles.heading}>
        <h2 id={`${id}-heading`}>Realized P&L by asset</h2>
        <div className={styles.controls}>
          <SegmentedControl
            className={controls.segmented}
            label="Asset order"
            options={SORTS}
            value={sort}
            onValueChange={(next) => {
              setSort(next);
              setAnnouncement(`Sorted by ${SORTS.find((s) => s.value === next)!.label}.`);
            }}
          />
          <SegmentedControl
            className={controls.segmented}
            label="Asset chart scale"
            options={SCALES}
            value={scale}
            onValueChange={(next) => {
              setScale(next);
              setAnnouncement(`${next === "shared" ? "Shared" : "Independent"} scales.`);
            }}
          />
          <Switch
            label="Dim flat trends"
            checked={dim}
            onCheckedChange={(next) => {
              setDim(next);
              setAnnouncement(next ? "Flat trends dimmed." : "All trends emphasized.");
            }}
          />
        </div>
      </header>
      <div className={styles.readout}>
        <p>
          <time dateTime={date}>
            {dayLabel(date)}, {date.slice(0, 4)}
          </time>
          <span className={styles.meta}>
            {active ? `${index + 1} of ${view.curve.length}` : "Latest"}
          </span>
        </p>
        <p>
          <span className={styles.meta}>Total</span>
          <strong data-pnl={pnlTone(total[index])} aria-label={signedMoney(total[index]!)}>
            <Amount cents={total[index]!} />
          </strong>
        </p>
        <div
          className={styles.legend}
          aria-label="Solid: asset P&L. Dashed: portfolio P&L, scaled to fit."
        >
          <span className={styles.solid} />
          Asset
          <span className={styles.dashed} />
          Portfolio, scaled to fit
        </div>
      </div>
      {series.length === 0 ? (
        <EmptyState
          title="No closed trades in this period"
          description="Choose a longer period to see realized P&L by asset."
        />
      ) : (
        <div
          className={styles.charts}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") {
              setCursor(null);
              setHoveredAsset(null);
            }
          }}
          onPointerCancel={() => setHoveredAsset(null)}
          onPointerDown={(event) => {
            if (event.pointerType !== "mouse") setHoveredAsset(null);
          }}
        >
          <div
            className={styles.cursorControl}
            role="slider"
            tabIndex={0}
            aria-label="Asset performance date"
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={index}
            aria-valuetext={`${dayLabel(date)}. ${all
              .filter((s) => chosen.includes(s.asset))
              .map((s) => `${s.asset} ${signedMoney(s.values[index]!)}`)
              .join(". ")}`}
            aria-describedby={`${id}-hint`}
            onKeyDown={onKey}
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible")) select(index);
            }}
            onBlur={(event) => {
              if (
                event.relatedTarget &&
                !event.currentTarget.parentElement?.contains(event.relatedTarget)
              )
                setCursor(null);
            }}
          />
          <p id={`${id}-hint`} className={styles.srOnly}>
            Left and right move one day across every chart. Page up and down move seven days. Home
            and End jump to the start and end. Escape shows the latest values.
          </p>
          <ul
            className={styles.grid}
            style={{ "--asset-columns": Math.min(4, series.length) } as CSSProperties}
          >
            {series.map((s) => {
              const flatDimmed = hovered === null && dim && s.change.flat;
              const domain = scale === "shared" ? shared : assetDomain(s.values);
              return (
                <motion.li
                  key={s.asset}
                  layout={reduce ? false : "position"}
                  layoutDependency={`${sort}-${chosen.join(",")}`}
                  transition={reduce ? { duration: 0 } : motionTokens.spring.smooth}
                  className={styles.asset}
                  data-asset={s.asset}
                  data-flat={s.change.flat}
                  onPointerEnter={(event) => {
                    if (event.pointerType === "mouse") setHoveredAsset(s.asset);
                  }}
                  onPointerLeave={(event) => {
                    if (event.pointerType === "mouse") setHoveredAsset(null);
                  }}
                >
                  <motion.div
                    className={styles.assetContent}
                    data-dimmed={flatDimmed}
                    initial={false}
                    animate={{
                      opacity: (hovered !== null ? hovered !== s.asset : flatDimmed) ? 0.28 : 1,
                    }}
                    transition={{ duration: reduce ? 0 : motionTokens.duration.standard }}
                  >
                    <div className={styles.assetHeading}>
                      <h3>{s.asset}</h3>
                      <strong
                        data-pnl={pnlTone(s.values[index])}
                        title={signedMoney(s.values[index]!)}
                      >
                        {signedMoney(s.values[index]!)}
                      </strong>
                    </div>
                    <p className={styles.trend}>
                      {s.change.flat ? (
                        <>
                          <HugeiconsIcon icon={MinusSignIcon} size={14} aria-hidden="true" />
                          <span>Flat</span>
                        </>
                      ) : (
                        <>
                          <ChangeIndicator value={s.change.percent} />
                          <span className={styles.meta}>
                            vs previous {last} {last === 1 ? "day" : "days"}
                          </span>
                        </>
                      )}
                    </p>
                    <LineChart
                      label={`${s.asset} realized P&L`}
                      data={view.curve.map((point, at) => ({
                        key: point.date,
                        label: `${dayLabel(point.date)}, 2026 · UTC`,
                        axisLabel: at === 0 || at === last ? dayLabel(point.date) : undefined,
                        values: { asset: s.values[at], portfolio: total[at] },
                      }))}
                      series={[
                        {
                          key: "asset",
                          label: s.asset,
                          color: pnlColor(s.realizedCents),
                          area: true,
                        },
                        {
                          key: "portfolio",
                          label: "Portfolio, scaled to fit",
                          color: "var(--portfolio-reference)",
                          dashed: true,
                          area: false,
                          domain: { min: ghost.low, max: ghost.high },
                          curve: "smooth",
                        },
                      ]}
                      domain={{ min: domain.low, max: domain.high }}
                      height={plotHeight}
                      curve="step"
                      legend={false}
                      tooltip={false}
                      yAxisSide="left"
                      keyboardNavigation={false}
                      activeIndex={active ? index : null}
                      onActiveChange={(next) => {
                        if (next !== null) select(next);
                      }}
                      formatValue={signedMoney}
                      formatTick={compactMoney}
                    />
                  </motion.div>
                  <div className={styles.assetFooter}>
                    <span>
                      {s.count} {s.count === 1 ? "trade" : "trades"}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={styles.trades}
                      disabled={!s.count}
                      aria-label={`View ${s.asset} trades`}
                      onClick={() => onFilter(s.asset)}
                    >
                      View trades{" "}
                      <HugeiconsIcon icon={ArrowUpRight01Icon} size={14} aria-hidden="true" />
                    </Button>
                  </div>
                </motion.li>
              );
            })}
          </ul>
        </div>
      )}
      <div className={styles.srOnly}>
        <table>
          <caption>Asset P&L, {dayLabel(date)}</caption>
          <thead>
            <tr>
              <th scope="col">Asset</th>
              <th scope="col">Net P&L</th>
              <th scope="col">Change from previous period</th>
              <th scope="col">Trend</th>
            </tr>
          </thead>
          <tbody>
            {series.map((s) => {
              return (
                <tr key={s.asset}>
                  <th scope="row">{s.asset}</th>
                  <td>{signedMoney(s.values[index]!)}</td>
                  <td>
                    {s.change.flat
                      ? "Flat"
                      : s.change.percent === null
                        ? "N/A"
                        : percent(s.change.percent)}
                  </td>
                  <td>
                    {s.change.flat
                      ? "Flat"
                      : s.change.percent === null
                        ? "Change unavailable"
                        : s.change.percent < 0
                          ? "Falling"
                          : s.change.percent > 0
                            ? "Rising"
                            : "Unchanged, with activity"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <span role="status" className={styles.srOnly}>
        {announcement}
      </span>
    </section>
  );
}
