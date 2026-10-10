"use client";

import { motion, useReducedMotion } from "motion/react";
import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { motionTokens } from "@/components/arc/motion-tokens";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { assetCurves, exposure, type PortfolioView, pnlMovements, tradeStats } from "./analytics";
import styles from "./analytics.module.css";
import { compactMoney } from "./metric-overview";
import {
  type DemoTrade,
  dayLabel,
  grossPnl,
  money,
  netPnl,
  percent,
  signedMoney,
  tradeFees,
} from "./model";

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
    ["Avg. trade", stats.averageCents === null ? "—" : signedMoney(stats.averageCents)],
    ["Average win", view.averageWinCents === null ? "No wins" : signedMoney(view.averageWinCents)],
    [
      "Average loss",
      view.averageLossCents === null ? "No losses" : signedMoney(view.averageLossCents),
    ],
    ["Avg. win / loss", stats.payoff === null ? "—" : `${stats.payoff.toFixed(2)}×`],
    [
      "Avg. holding time",
      stats.holdingDays === null ? "—" : `${stats.holdingDays.toFixed(1)} days`,
    ],
    ["Best trade", stats.bestCents === null ? "—" : signedMoney(stats.bestCents)],
    ["Worst trade", stats.worstCents === null ? "—" : signedMoney(stats.worstCents)],
  ];
  return (
    <section className={styles.panel} aria-labelledby="statistics-heading">
      <h2 id="statistics-heading">Closed trade stats</h2>
      <div className={styles.winRate}>
        <span>Win rate</span>
        <strong>{view.winRate === null ? "Not available" : percent(view.winRate)}</strong>
        <span>
          {view.wins} wins · {view.losses} losses · {view.closed.length - view.wins - view.losses}{" "}
          flat
        </span>
      </div>
      <dl className={styles.stats}>
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type OpenTrade = (trade: DemoTrade, trigger: HTMLButtonElement) => void;
export function PnlBreakdown({
  view,
  onOpenTrade,
}: {
  view: PortfolioView;
  onOpenTrade: OpenTrade;
}) {
  const [active, setActive] = useState(3);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const reduce = useReducedMotion();
  const movements = useMemo(() => pnlMovements(view.closed), [view]);
  const selected = movements[active]!;
  const low = Math.min(0, ...movements.flatMap((item) => [item.from, item.to]));
  const high = Math.max(1, ...movements.flatMap((item) => [item.from, item.to]));
  const y = (value: number) => 18 + (1 - (value - low) / (high - low)) * 168;
  const valueOf = (trade: DemoTrade) =>
    selected.key === "fees"
      ? -tradeFees(trade)
      : selected.key === "net"
        ? netPnl(trade)
        : grossPnl(trade, trade.exit!.priceCents);
  const trades = [...selected.trades].sort(
    (a, b) => Math.abs(valueOf(b)) - Math.abs(valueOf(a)) || a.id.localeCompare(b.id),
  );
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? 3
          : ["ArrowRight", "ArrowDown"].includes(event.key)
            ? (active + 1) % 4
            : ["ArrowLeft", "ArrowUp"].includes(event.key)
              ? (active + 3) % 4
              : null;
    if (next !== null) {
      event.preventDefault();
      setActive(next);
      refs.current[next]?.focus();
    }
  };
  return (
    <section className={styles.panel} aria-labelledby="pnl-breakdown-heading">
      <div className={styles.header}>
        <h2 id="pnl-breakdown-heading">P&L breakdown</h2>
        <span className={styles.meta}>{view.closed.length} closed trades</span>
      </div>
      <div className={styles.waterfallLayout}>
        <div>
          <p className={styles.total}>{signedMoney(view.realizedCents)}</p>
          <div className={styles.waterfall}>
            <svg viewBox="0 0 600 208" preserveAspectRatio="none" aria-hidden="true">
              <line x1="0" x2="600" y1={y(0)} y2={y(0)} className={styles.baseline} />
              {movements.map((item, index) => (
                <g key={item.key}>
                  <motion.rect
                    initial={false}
                    animate={{
                      y: Math.min(y(item.from), y(item.to)),
                      height: Math.max(2, Math.abs(y(item.to) - y(item.from))),
                    }}
                    transition={reduce ? { duration: 0 } : motionTokens.spring.snappy}
                    x={index * 150 + 24}
                    width="102"
                    rx="4"
                    className={styles.waterfallBar}
                    data-active={index === active}
                    data-negative={item.value < 0}
                  />
                  {index < 2 && (
                    <line
                      x1={index * 150 + 126}
                      x2={(index + 1) * 150 + 24}
                      y1={y(item.to)}
                      y2={y(item.to)}
                      className={styles.connector}
                    />
                  )}
                </g>
              ))}
            </svg>
            <div
              role="radiogroup"
              aria-label="P&L movements"
              className={styles.movementButtons}
              onKeyDown={onKey}
            >
              {movements.map((item, index) => (
                <button
                  key={item.key}
                  type="button"
                  role="radio"
                  aria-checked={index === active}
                  tabIndex={index === active ? 0 : -1}
                  aria-label={`${item.label}, ${signedMoney(item.value)}`}
                  ref={(node) => {
                    refs.current[index] = node;
                  }}
                  onClick={() => setActive(index)}
                >
                  <span>{item.label}</span>
                  <strong>{compactMoney(item.value)}</strong>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className={styles.contributors} aria-label={`${selected.label} trades`}>
          <div className={styles.header}>
            <h3>{selected.label}</h3>
            <span className={styles.meta}>{trades.length} trades</span>
          </div>
          <p className={styles.subtotal} aria-live="polite">
            {signedMoney(selected.value)}
          </p>
          {trades.length ? (
            <ul className={styles.tradeList}>
              {trades.map((trade) => (
                <li key={trade.id}>
                  <button
                    type="button"
                    onClick={(event) => onOpenTrade(trade, event.currentTarget)}
                    aria-label={`Inspect ${trade.id} ${selected.label}`}
                  >
                    <span>
                      <b>
                        {trade.asset} <span className={styles.meta}>{trade.side}</span>
                      </b>
                      <small>
                        {dayLabel(trade.exit!.date)} · {trade.id}
                      </small>
                    </span>
                    <strong>{signedMoney(valueOf(trade))}</strong>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>No trades</p>
          )}
        </div>
      </div>
    </section>
  );
}

export function AssetPerformance({
  view,
  onFilter,
}: {
  view: PortfolioView;
  onFilter: (asset: string) => void;
}) {
  const [scale, setScale] = useState("shared");
  const [sort, setSort] = useState("pnl");
  const [cursor, setCursor] = useState<{ date: string; index: number } | null>(null);
  const reduce = useReducedMotion();
  const all = useMemo(() => assetCurves(view), [view]);
  const series = [...all].sort((a, b) =>
    sort === "name"
      ? a.asset.localeCompare(b.asset)
      : b.realizedCents - a.realizedCents || a.asset.localeCompare(b.asset),
  );
  const last = view.curve.length - 1;
  // A changed range invalidates the old cursor rather than silently moving it to another date.
  const index = cursor && view.curve[cursor.index]?.date === cursor.date ? cursor.index : last;
  const select = (next: number) => {
    const at = Math.max(0, Math.min(last, next));
    setCursor({ index: at, date: view.curve[at]!.date });
  };
  const min = Math.min(0, ...all.flatMap((asset) => asset.values));
  const max = Math.max(1, ...all.flatMap((asset) => asset.values));
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      setCursor(null);
      event.preventDefault();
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
      select(next);
    }
  };
  return (
    <section className={styles.panel} aria-labelledby="asset-performance-heading">
      <div className={styles.header}>
        <h2 id="asset-performance-heading">Realized P&L by asset</h2>
        <div className={styles.controls}>
          <SegmentedControl
            label="Asset order"
            options={[
              { value: "pnl", label: "P&L" },
              { value: "name", label: "Name" },
            ]}
            value={sort}
            onValueChange={setSort}
          />
          <SegmentedControl
            label="Asset chart scale"
            options={[
              { value: "shared", label: "Shared scale" },
              { value: "independent", label: "Independent" },
            ]}
            value={scale}
            onValueChange={setScale}
          />
        </div>
      </div>
      <div className={styles.header}>
        <span className={styles.meta}>{dayLabel(view.curve[index]!.date)}, 2026 · UTC</span>
        <span className={styles.meta}>Net of fees · Cumulative</span>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Asset performance date"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={index}
        aria-valuetext={`${dayLabel(view.curve[index]!.date)}. ${all.map((asset) => `${asset.asset} ${signedMoney(asset.values[index]!)}`).join(". ")}`}
        onKeyDown={onKey}
        className={styles.assetCharts}
      >
        {series.map((asset) => {
          const lo = scale === "shared" ? min : Math.min(0, ...asset.values);
          const hi = scale === "shared" ? max : Math.max(1, ...asset.values);
          const y = (value: number) => 12 + (1 - (value - lo) / (hi - lo)) * 96;
          const x = (at: number) => 8 + (at / Math.max(1, last)) * 284;
          // Realized P&L changes on closing dates; a step line does not invent intermediate gains.
          const path = asset.values
            .map((value, at) => (at === 0 ? `M${x(at)},${y(value)}` : `H${x(at)}V${y(value)}`))
            .join("");
          return (
            <motion.div
              layout={!reduce}
              transition={motionTokens.spring.snappy}
              key={asset.asset}
              className={styles.assetPanel}
            >
              <div className={styles.header}>
                <h3>{asset.asset}</h3>
                <strong>{signedMoney(asset.values[index]!)}</strong>
              </div>
              <svg
                viewBox="0 0 360 132"
                aria-hidden="true"
                className={styles.assetPlot}
                onPointerMove={(event) => {
                  if (event.pointerType === "mouse" || event.buttons) {
                    const rect = event.currentTarget.getBoundingClientRect();
                    select(
                      Math.round(
                        ((((event.clientX - rect.left) / rect.width) * 360 - 8) / 284) * last,
                      ),
                    );
                  }
                }}
                onPointerDown={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  select(
                    Math.round(
                      ((((event.clientX - rect.left) / rect.width) * 360 - 8) / 284) * last,
                    ),
                  );
                }}
                onPointerLeave={(event) => {
                  if (event.pointerType === "mouse") setCursor(null);
                }}
              >
                <line x1="8" x2="292" y1={y(0)} y2={y(0)} className={styles.baseline} />
                <path d={path} className={styles.assetLine} />
                <line x1={x(index)} x2={x(index)} y1="8" y2="112" className={styles.connector} />
                <circle cx={x(index)} cy={y(asset.values[index]!)} r="3" className={styles.dot} />
                <text x="304" y="18" className={styles.axis}>
                  {compactMoney(hi)}
                </text>
                <text x="304" y="110" className={styles.axis}>
                  {compactMoney(lo)}
                </text>
                <text x="8" y="130" className={styles.axis}>
                  {dayLabel(view.start.date)}
                </text>
                <text x="292" y="130" textAnchor="end" className={styles.axis}>
                  {dayLabel(view.current.date)}
                </text>
              </svg>
              <span className={styles.meta}>
                {asset.count} trades ·{" "}
                {asset.count
                  ? `${asset.profitFactor === null ? "—" : asset.profitFactor.toFixed(2)} PF`
                  : "—"}
              </span>
            </motion.div>
          );
        })}
      </div>
      <div className={styles.assetActions}>
        {series.map((asset) => (
          <Button
            key={asset.asset}
            variant="ghost"
            disabled={!asset.count}
            onClick={() => onFilter(asset.asset)}
          >
            View {asset.asset} trades
          </Button>
        ))}
      </div>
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
              ["Long", money(value.longCents)],
              ["Short", money(value.shortCents)],
            ].map(([label, amount]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{amount}</dd>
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
