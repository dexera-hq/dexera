"use client";

import {
  AnimatePresence,
  animate,
  motion,
  useInView,
  useIsPresent,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatedCounter } from "@/components/arc/animated-counter/animated-counter";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { type PortfolioView, pnlMovements } from "./analytics";
import {
  compactMoney,
  type DemoTrade,
  dayLabel,
  grossPnl,
  netPnl,
  percent,
  signedMoney,
  tradeFees,
} from "./model";
import styles from "./pnl-breakdown.module.css";

type Movement = ReturnType<typeof pnlMovements>[number];
type OpenTrade = (trade: DemoTrade, trigger: HTMLButtonElement) => void;
const UNITS = [
  { value: "usd", label: "USD" },
  { value: "percent", label: "% of equity" },
];
const HEIGHT = 280;
const TOP = 32;
const BOTTOM = 232;
const LEFT = 52;
const RIGHT = 12;

function contribution(trade: DemoTrade, movement: Movement) {
  return movement.key === "fees"
    ? -tradeFees(trade)
    : movement.key === "net"
      ? netPnl(trade)
      : grossPnl(trade, trade.exit!.priceCents);
}

function MoneyCounter({ cents }: { cents: number }) {
  return (
    <AnimatedCounter
      value={Math.abs(cents) / 100}
      prefix={cents < 0 ? "−$" : cents > 0 ? "+$" : "$"}
      decimals={2}
    />
  );
}

export function PnlBreakdown({
  view,
  onOpenTrade,
}: {
  view: PortfolioView;
  onOpenTrade: OpenTrade;
}) {
  const [active, setActive] = useState(0);
  const [preview, setPreview] = useState<number | null>(null);
  const [unit, setUnit] = useState("usd");
  const reduce = !!useReducedMotion();
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const movements = useMemo(() => pnlMovements(view.closed), [view.closed]);
  const selected = movements[preview ?? active]!;
  const trades = [...selected.trades].sort(
    (a, b) =>
      Math.abs(contribution(b, selected)) - Math.abs(contribution(a, selected)) ||
      a.id.localeCompare(b.id),
  );
  const range = `${dayLabel(view.start.date)} to ${dayLabel(view.current.date)}`;
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [selected.key, view.start.date]);
  const select = (index: number) => {
    setActive(index);
    setPreview(null);
  };
  const openTrade: OpenTrade = (trade, trigger) => {
    // Keep the previewed row mounted while the drawer covers the block, so focus can return.
    select(preview ?? active);
    onOpenTrade(trade, trigger);
  };
  return (
    <section
      className={styles.panel}
      aria-labelledby={`${id}-heading`}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setPreview(null);
      }}
    >
      <header className={styles.header}>
        <div>
          <h2 id={`${id}-heading`}>P&L breakdown</h2>
          <p className={styles.range}>{range}</p>
        </div>
        <SegmentedControl
          label="P&L chart units"
          options={UNITS}
          value={unit}
          onValueChange={setUnit}
        />
      </header>
      <div className={styles.summary}>
        <div className={styles.headline}>
          <span className={styles.label}>Net P&L</span>
          <div className={styles.total}>
            <MoneyCounter cents={view.realizedCents} />
          </div>
          <p className={styles.range}>
            {view.closed.length} closed {view.closed.length === 1 ? "trade" : "trades"}
          </p>
        </div>
        <dl className={styles.metrics}>
          {movements.slice(0, 3).map((item) => (
            <div key={item.key}>
              <dt>{item.label}</dt>
              <dd>
                <MoneyCounter cents={item.value} />
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className={styles.body}>
        <WaterfallChart
          movements={movements}
          equity={view.start.equityCents}
          unit={unit}
          active={active}
          highlighted={preview ?? active}
          onSelect={select}
          onPreview={setPreview}
          detailsId={`${id}-trades`}
          range={range}
        />
        <section
          className={styles.contributors}
          id={`${id}-trades`}
          aria-label={`${selected.label} trades`}
        >
          <div className={styles.detailHeading}>
            <AnimatePresence initial={false} mode="popLayout">
              <motion.h3
                key={selected.key}
                initial={{ opacity: 0, y: reduce ? 0 : 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: reduce ? 0 : -6 }}
                transition={{ duration: reduce ? 0 : motionTokens.duration.fast }}
              >
                {selected.label}
              </motion.h3>
            </AnimatePresence>
          </div>
          <div className={styles.subtotal}>
            <MoneyCounter cents={selected.value} />
          </div>
          <p className={styles.range}>
            {trades.length} {trades.length === 1 ? "trade" : "trades"}
          </p>
          <motion.ul ref={list} layoutScroll className={styles.tradeList}>
            <AnimatePresence initial={false} mode="popLayout">
              {trades.map((trade) => (
                <ContributorRow
                  key={trade.id}
                  trade={trade}
                  movement={selected}
                  reduce={reduce}
                  onOpenTrade={openTrade}
                />
              ))}
            </AnimatePresence>
            {!trades.length && <li className={styles.empty}>No trades in this period</li>}
          </motion.ul>
        </section>
      </div>
      <div className={styles.srOnly}>
        <table>
          <caption>P&L breakdown, {range}</caption>
          <thead>
            <tr>
              <th scope="col">Movement</th>
              <th scope="col">Amount</th>
              <th scope="col">Share of starting equity</th>
              <th scope="col">Trades</th>
            </tr>
          </thead>
          <tbody>
            {movements.map((item) => (
              <tr key={item.key}>
                <th scope="row">{item.label}</th>
                <td>{signedMoney(item.value)}</td>
                <td>{percent((item.value / view.start.equityCents) * 100)}</td>
                <td>{item.trades.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p role="status">
          {movements[active]!.label}. {signedMoney(movements[active]!.value)}.{" "}
          {movements[active]!.trades.length}{" "}
          {movements[active]!.trades.length === 1 ? "trade" : "trades"}.
        </p>
      </div>
    </section>
  );
}

function WaterfallChart({
  movements,
  equity,
  unit,
  active,
  highlighted,
  onSelect,
  onPreview,
  detailsId,
  range,
}: {
  movements: Movement[];
  equity: number;
  unit: string;
  active: number;
  highlighted: number;
  onSelect: (index: number) => void;
  onPreview: (index: number | null) => void;
  detailsId: string;
  range: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [width, setWidth] = useState(600);
  const reduce = !!useReducedMotion();
  const inView = useInView(container, { once: true, amount: 0.2 });
  const transition = reduce ? { duration: 0 } : motionTokens.spring.smooth;
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(1, entry!.contentRect.width)),
    );
    observer.observe(container.current!);
    return () => observer.disconnect();
  }, []);
  const low = Math.min(0, ...movements.flatMap((item) => [item.from, item.to]));
  const high = Math.max(100, ...movements.flatMap((item) => [item.from, item.to]));
  const rough = (high - low) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((value) => value * magnitude >= rough)! * magnitude;
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step;
  const ticks = Array.from(
    { length: Math.round((max - min) / step) + 1 },
    (_, index) => min + index * step,
  );
  const y = (value: number) => TOP + (1 - (value - min) / (max - min)) * (BOTTOM - TOP);
  const column = Math.max(1, width - LEFT - RIGHT) / movements.length;
  const barWidth = Math.min(72, column * 0.58);
  const x = (index: number) => LEFT + column * (index + 0.5);
  const format = (cents: number, signed = false) => {
    const prefix = signed && cents > 0 ? "+" : "";
    return (
      prefix +
      (unit === "percent"
        ? `${((cents / equity) * 100).toFixed(signed ? 2 : 1)}%`
        : compactMoney(cents))
    );
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? movements.length - 1
          : ["ArrowRight", "ArrowDown"].includes(event.key)
            ? (active + 1) % movements.length
            : ["ArrowLeft", "ArrowUp"].includes(event.key)
              ? (active + movements.length - 1) % movements.length
              : null;
    if (next !== null) {
      event.preventDefault();
      onSelect(next);
      buttons.current[next]?.focus();
    }
  };
  return (
    <div className={styles.chart} ref={container}>
      <svg
        viewBox={`0 0 ${width} ${HEIGHT}`}
        role="img"
        aria-label={`P&L waterfall, ${range}. ${movements.map((item) => `${item.label} ${signedMoney(item.value)}`).join(", ")}.`}
      >
        <title>P&L waterfall</title>
        {ticks.map((value) => (
          <g key={value}>
            <line
              x1={LEFT}
              x2={width - RIGHT}
              y1={y(value)}
              y2={y(value)}
              className={value === 0 ? styles.baseline : styles.gridline}
            />
            <text
              x={LEFT - 10}
              y={y(value)}
              dominantBaseline="middle"
              textAnchor="end"
              className={styles.tick}
            >
              {format(value)}
            </text>
          </g>
        ))}
        {movements.map((item, index) => {
          const from = inView || reduce ? item.from : 0;
          const to = inView || reduce ? item.to : 0;
          const top = Math.min(y(from), y(to));
          const bottom = Math.max(y(from), y(to));
          return (
            <g key={item.key}>
              {index < movements.length - 1 && (
                <motion.line
                  initial={false}
                  animate={{
                    x1: x(index) + barWidth / 2,
                    x2: x(index + 1) - barWidth / 2,
                    y1: y(to),
                    y2: y(to),
                  }}
                  transition={transition}
                  className={styles.connector}
                />
              )}
              <motion.rect
                initial={false}
                animate={{
                  x: x(index) - column / 2 + 4,
                  width: Math.max(1, column - 8),
                  opacity: index === highlighted ? 1 : 0,
                }}
                transition={reduce ? { duration: 0 } : { duration: motionTokens.duration.fast }}
                y={8}
                height={HEIGHT - 8}
                rx={8}
                className={styles.highlight}
              />
              <motion.rect
                initial={false}
                animate={{
                  x: x(index) - barWidth / 2,
                  y: top,
                  width: barWidth,
                  height: Math.max(2, bottom - top),
                  opacity: index === highlighted ? 1 : 0.65,
                }}
                transition={transition}
                rx={4}
                className={styles.bar}
                data-negative={item.value < 0}
                data-total={item.key === "net"}
              />
              <BarValue
                value={inView || reduce ? item.value : 0}
                x={x(index)}
                y={top - 10}
                active={index === highlighted}
                format={(value) => format(value, true)}
                reduce={reduce}
              />
            </g>
          );
        })}
      </svg>
      <div
        role="radiogroup"
        aria-label="P&L movements"
        className={styles.movementButtons}
        onKeyDown={onKey}
        style={{ left: LEFT, right: RIGHT }}
      >
        {movements.map((item, index) => (
          <button
            key={item.key}
            type="button"
            role="radio"
            aria-checked={index === active}
            aria-controls={detailsId}
            aria-label={`${item.label}, ${signedMoney(item.value)}, ${item.trades.length} trades`}
            tabIndex={index === active ? 0 : -1}
            data-highlighted={index === highlighted}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            onClick={() => onSelect(index)}
            onFocus={() => onPreview(null)}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") onPreview(index);
            }}
          >
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function BarValue({
  value,
  x,
  y,
  active,
  format,
  reduce,
}: {
  value: number;
  x: number;
  y: number;
  active: boolean;
  format: (value: number) => string;
  reduce: boolean;
}) {
  const amount = useMotionValue(value);
  const label = useTransform(() => format(amount.get()));
  useEffect(() => {
    if (reduce) {
      amount.jump(value);
      return;
    }
    const animation = animate(amount, value, motionTokens.spring.smooth);
    return () => animation.stop();
  }, [amount, value, reduce]);
  return (
    <motion.text
      initial={false}
      animate={{ x, y, opacity: active ? 1 : 0.7 }}
      transition={reduce ? { duration: 0 } : motionTokens.spring.smooth}
      textAnchor="middle"
      className={styles.barValue}
    >
      {label}
    </motion.text>
  );
}

function ContributorRow({
  trade,
  movement,
  reduce,
  onOpenTrade,
}: {
  trade: DemoTrade;
  movement: Movement;
  reduce: boolean;
  onOpenTrade: OpenTrade;
}) {
  const present = useIsPresent();
  return (
    <motion.li
      layout={reduce ? false : "position"}
      initial={{ opacity: 0, y: reduce ? 0 : 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: reduce ? 0 : -4 }}
      transition={reduce ? { duration: 0 } : motionTokens.spring.smooth}
      aria-hidden={present ? undefined : true}
    >
      <button
        type="button"
        tabIndex={present ? 0 : -1}
        aria-label={`Inspect ${trade.id} ${movement.label}`}
        onClick={(event) => onOpenTrade(trade, event.currentTarget)}
      >
        <span>
          <b>
            {trade.asset}
            <span className={styles.side}>{trade.side}</span>
          </b>
          <small>
            {dayLabel(trade.exit!.date)} · {trade.id}
          </small>
        </span>
        <motion.strong
          key={movement.key}
          initial={{ opacity: 0, y: reduce ? 0 : 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduce ? 0 : motionTokens.duration.fast }}
        >
          {signedMoney(contribution(trade, movement))}
        </motion.strong>
      </button>
    </motion.li>
  );
}
