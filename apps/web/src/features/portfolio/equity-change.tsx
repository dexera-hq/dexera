"use client";

import {
  ArrowDownRight01Icon,
  ArrowUpRight01Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  AnimatePresence,
  animate,
  motion,
  useIsPresent,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { type KeyboardEvent, type Ref, useEffect, useId, useRef, useState } from "react";
import { AnimatedCounter } from "@/components/arc/animated-counter/animated-counter";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import Tooltip from "@/components/arc/tooltip/tooltip";
import { pnlTone } from "./colors";
import styles from "./equity-change.module.css";
import {
  byMarket,
  contribution,
  equityDomain,
  isNeutral,
  isTotal,
  MOVEMENTS,
} from "./equity-movements";
import {
  type Contribution,
  compactMoney,
  dayLabel,
  type Movement,
  money,
  type PortfolioView,
  percent,
  signedMoney,
} from "./model";
import controls from "./view-controls.module.css";

const UNITS = [
  { value: "usd", label: "USD" },
  { value: "percent", label: "% of start" },
];
const TOP = 32;
const LEFT = 52;
const RIGHT = 12;

/** A line of the list, or the one that stands for the rest of them. */
type Line = Pick<Contribution, "id" | "value"> & { label: string; detail: string };
const REST = "other";
const line = (entry: Contribution): Line => ({
  id: entry.id,
  value: entry.value,
  ...contribution(entry),
});
const marketCount = (count: number) => `${count} ${count === 1 ? "market" : "markets"}`;

/** What a movement is made of, where it has parts. */
const parts = (item: Movement) => (byMarket(item) ? marketCount(item.entries.length) : "");
/** A movement as it is said. */
const spoken = (item: Movement) =>
  [MOVEMENTS[item.kind].label, amountLabel(item), parts(item)].filter(Boolean);
function amountLabel(item: Movement) {
  return isTotal(item) ? money(item.value) : signedMoney(item.value);
}
function AmountCounter({
  cents,
  total = false,
  neutral = false,
  percentOf,
}: {
  cents: number;
  total?: boolean;
  neutral?: boolean;
  percentOf?: number;
}) {
  const asPercent = percentOf !== undefined && percentOf > 0;
  const sign = cents < 0 ? "−" : cents > 0 && !total ? "+" : "";
  return (
    <span data-pnl={total || neutral ? undefined : pnlTone(cents)}>
      <AnimatedCounter
        value={asPercent ? (Math.abs(cents) / percentOf) * 100 : Math.abs(cents) / 100}
        prefix={`${sign}${asPercent ? "" : "$"}`}
        suffix={asPercent ? "%" : undefined}
        decimals={2}
      />
    </span>
  );
}

function InsightLabel({ label, explanation }: { label: string; explanation: string }) {
  return (
    <Tooltip content={explanation} appearance="chart" openOnPress>
      <button type="button" className={styles.insightLabel}>
        <span>{label}</span>
        <HugeiconsIcon icon={InformationCircleIcon} size={14} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}

export function EquityChange({ view }: { view: PortfolioView }) {
  const [pinned, setPinned] = useState<Movement["kind"]>("gains");
  const [preview, setPreview] = useState<number | null>(null);
  const [unit, setUnit] = useState("usd");
  const [expanded, setExpanded] = useState<string | null>(null);
  const reduce = !!useReducedMotion();
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const focusExpanded = useRef(false);
  const movements = view.movements;
  // A period that is less known has fewer movements.
  const active = Math.max(
    movements.findIndex(({ kind }) => kind === pinned),
    0,
  );
  // What was earned. Money that came or went changed equity too, and is not a result.
  const result = view.current.pnlCents;
  const transfers = view.wallets.transfersCents;
  const chartUnit = view.start.equityCents > 0 ? unit : "usd";
  const percentOf = chartUnit === "percent" ? view.start.equityCents : undefined;
  const selected = movements[Math.min(preview ?? active, movements.length - 1)]!;
  const { label } = MOVEMENTS[selected.kind];
  const entries = [...selected.entries].sort(
    (a, b) => Math.abs(b.value) - Math.abs(a.value) || a.id.localeCompare(b.id),
  );
  const entryKey = `${selected.kind}-${view.start.date}-${view.current.date}`;
  const folded = entries.length > 6 && expanded !== entryKey;
  const remainder = entries.slice(5);
  const size = (items: readonly Contribution[]) =>
    items.reduce((sum, entry) => sum + Math.abs(entry.value), 0);
  const magnitude = size(entries);
  const rest: Line = {
    id: REST,
    label: "Other markets",
    detail: marketCount(remainder.length),
    value: remainder.reduce((sum, entry) => sum + entry.value, 0),
  };
  const lines = (folded ? entries.slice(0, 5) : entries).map(line);
  if (folded) lines.push(rest);
  const startYear = view.start.date.slice(0, 4);
  const endYear = view.current.date.slice(0, 4);
  const range = `${dayLabel(view.start.date)}${startYear === endYear ? "" : `, ${startYear}`} – ${dayLabel(view.current.date)}, ${endYear}`;
  const firstOtherId = remainder[0]?.id;
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [selected.kind, view.start.date]);
  useEffect(() => {
    if (!focusExpanded.current || expanded !== entryKey || !firstOtherId) return;
    focusExpanded.current = false;
    const row = Array.from(
      list.current?.querySelectorAll<HTMLElement>("[data-contributor]") ?? [],
    ).find((node) => node.dataset.contributor === firstOtherId);
    row?.focus();
  }, [expanded, entryKey, firstOtherId]);
  const select = (index: number) => {
    setPinned(movements[index]!.kind);
    setPreview(null);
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
          <h2 id={`${id}-heading`}>Equity change</h2>
        </div>
        {view.start.equityCents > 0 ? (
          <SegmentedControl
            className={controls.segmented}
            label="Equity chart units"
            options={UNITS}
            value={chartUnit}
            onValueChange={setUnit}
          />
        ) : (
          <p className={styles.range}>USD</p>
        )}
      </header>
      <div className={styles.summary}>
        <div className={styles.headline}>
          <span className={styles.label}>Ending equity</span>
          <div className={styles.total}>
            <AmountCounter cents={view.current.equityCents} total />
          </div>
          <div className={styles.change}>
            {result !== 0 && (
              <HugeiconsIcon
                icon={result > 0 ? ArrowUpRight01Icon : ArrowDownRight01Icon}
                size={16}
                data-pnl={pnlTone(result)}
                aria-hidden="true"
              />
            )}
            <AmountCounter cents={result} />
            {view.start.equityCents > 0 && view.changePct !== null && (
              <span data-pnl={pnlTone(view.changePct)}>
                <AnimatedCounter
                  value={Math.abs(view.changePct)}
                  prefix={view.changePct < 0 ? "−" : view.changePct > 0 ? "+" : ""}
                  suffix="%"
                  decimals={2}
                />
              </span>
            )}
            <span className={styles.range}>P&L since {dayLabel(view.start.date)}</span>
          </div>
          {transfers !== null && transfers !== 0 && (
            <div className={styles.change}>
              <AmountCounter cents={transfers} neutral />
              <span className={styles.range}>net {transfers > 0 ? "deposits" : "withdrawals"}</span>
            </div>
          )}
        </div>
        <dl className={styles.metrics} aria-label="Equity change insights">
          <div>
            <dt>
              <InsightLabel
                label="Fees / realized gains"
                explanation="Fees paid ÷ gross realized gains × 100"
              />
            </dt>
            <dd>
              {view.feesToGainsPct === null ? (
                <span aria-label="Unavailable">—</span>
              ) : (
                <span data-pnl={view.feesToGainsPct > 0 ? "negative" : "neutral"}>
                  <AnimatedCounter value={view.feesToGainsPct} suffix="%" decimals={2} />
                </span>
              )}
            </dd>
            {view.feesToGainsPct === null && (
              <dd className={styles.metricContext}>
                {movements.some((item) => item.kind === "gains")
                  ? "No gross realized gains"
                  : "Not wholly known for this period"}
              </dd>
            )}
          </div>
        </dl>
      </div>
      <div className={styles.body}>
        <WaterfallChart
          movements={movements}
          equity={view.start.equityCents}
          unit={chartUnit}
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
          aria-label={`${label} details`}
          aria-description={percentOf === undefined ? undefined : "Percentages of starting equity."}
        >
          <div className={styles.detailHeading}>
            <div className={styles.detailTitle}>
              <span
                className={styles.movementDot}
                data-neutral={isNeutral(selected) || undefined}
                data-pnl={isNeutral(selected) ? undefined : pnlTone(selected.value)}
                data-tone={selected.kind === "fees" && selected.value !== 0 ? "cost" : undefined}
                aria-hidden="true"
              />
              <AnimatePresence initial={false} mode="popLayout">
                <motion.h3
                  key={selected.kind}
                  initial={{ opacity: 0, y: reduce ? 0 : 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: reduce ? 0 : -6 }}
                  transition={{ duration: reduce ? 0 : motionTokens.duration.fast }}
                >
                  {label}
                </motion.h3>
              </AnimatePresence>
            </div>
            <div className={styles.subtotal} data-neutral={isNeutral(selected) || undefined}>
              <AmountCounter
                cents={selected.value}
                total={isTotal(selected)}
                neutral={selected.kind !== "fees"}
                percentOf={percentOf}
              />
            </div>
          </div>
          <p className={styles.detailCount}>
            {byMarket(selected) ? "By market" : MOVEMENTS[selected.kind].description}
          </p>
          {byMarket(selected) && (
            <p className={styles.srOnly}>{MOVEMENTS[selected.kind].description}</p>
          )}
          <motion.ul
            ref={list}
            layoutScroll
            className={styles.tradeList}
            data-expanded={expanded === entryKey}
          >
            <AnimatePresence initial={false} mode="popLayout">
              {lines.map((entry) => (
                <ContributorRow
                  key={entry.id}
                  line={entry}
                  movement={selected}
                  percentOf={percentOf}
                  share={
                    magnitude === 0
                      ? 0
                      : (entry === rest ? size(remainder) : Math.abs(entry.value)) / magnitude
                  }
                  reduce={reduce}
                  onExpand={
                    entry === rest
                      ? () => {
                          select(preview ?? active);
                          focusExpanded.current = true;
                          setExpanded(entryKey);
                        }
                      : undefined
                  }
                />
              ))}
            </AnimatePresence>
            {!entries.length && <li className={styles.empty}>No contributions in this period</li>}
          </motion.ul>
        </section>
      </div>
      <div className={styles.srOnly}>
        <table>
          <caption>Equity change, {range}</caption>
          <thead>
            <tr>
              <th scope="col">Movement</th>
              <th scope="col">Amount</th>
              <th scope="col">Share of starting equity</th>
              <th scope="col">Contributors</th>
            </tr>
          </thead>
          <tbody>
            {movements.map((item) => (
              <tr key={item.kind}>
                <th scope="row">{MOVEMENTS[item.kind].label}</th>
                <td>{amountLabel(item)}</td>
                <td>
                  {view.start.equityCents > 0
                    ? percent((item.value / view.start.equityCents) * 100)
                    : "Not available"}
                </td>
                <td>{parts(item)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p role="status">{spoken(movements[active]!).join(". ")}.</p>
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
  const axis = useRef<SVGGElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [{ width, height }, setSize] = useState({ width: 600, height: 280 });
  const [axisWidth, setAxisWidth] = useState(LEFT);
  const [hovered, setHovered] = useState<number | null>(null);
  const reduce = !!useReducedMotion();
  const transition = reduce ? { duration: 0 } : motionTokens.spring.smooth;
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: Math.max(1, entry!.contentRect.width),
        height: Math.max(280, entry!.contentRect.height),
      }),
    );
    observer.observe(container.current!);
    // SVG text metrics change with units, font loading and period. Keep an 8px gap
    // from the plot and 4px inside the chart without truncating the tick values.
    const axisObserver = new ResizeObserver(([entry]) =>
      setAxisWidth(Math.max(LEFT, Math.ceil(entry!.contentRect.width) + 12)),
    );
    axisObserver.observe(axis.current!);
    return () => {
      observer.disconnect();
      axisObserver.disconnect();
    };
  }, []);
  // The labeled, cropped axis keeps small fee movements readable alongside account totals.
  const { min, max, ticks } = equityDomain(movements, equity);
  const bottomY = height - 48;
  const y = (value: number) =>
    TOP + (1 - (Math.max(min, Math.min(max, value)) - min) / (max - min)) * (bottomY - TOP);
  const left = width < 300 ? 8 : axisWidth;
  const right = width < 300 ? 0 : RIGHT;
  const column = Math.max(1, width - left - right) / movements.length;
  const barWidth = Math.min(72, column * 0.58);
  const x = (index: number) => left + column * (index + 0.5);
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
    <div
      className={styles.chart}
      ref={container}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") {
          setHovered(null);
          onPreview(null);
        }
      }}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Equity waterfall, ${range}. ${movements.map((item) => `${MOVEMENTS[item.kind].label} ${amountLabel(item)}`).join(", ")}.`}
      >
        <title>Equity waterfall</title>
        {ticks.map((value) => (
          <line
            key={value}
            x1={left}
            x2={width - right}
            y1={y(value)}
            y2={y(value)}
            className={value === 0 ? styles.baseline : styles.gridline}
          />
        ))}
        <g ref={axis} data-axis-labels="true">
          {width >= 300 &&
            ticks.map((value) => (
              <text
                key={value}
                x={left - 8}
                y={y(value)}
                dominantBaseline="middle"
                textAnchor="end"
                className={styles.tick}
              >
                {format(value)}
              </text>
            ))}
        </g>
        <motion.rect
          initial={false}
          animate={{
            x: x(hovered ?? highlighted) - column / 2 + 4,
            width: Math.max(1, column - 8),
            opacity: hovered === null ? 0 : 1,
          }}
          transition={transition}
          y={8}
          height={height - 8}
          rx={8}
          className={styles.highlight}
        />
        {movements.map((item, index) => {
          const from = item.from;
          const to = item.to;
          const top = Math.min(y(from), y(to));
          const bottom = Math.max(y(from), y(to));
          return (
            <g key={item.kind}>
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
                  x: x(index) - barWidth / 2,
                  y: top,
                  width: barWidth,
                  height: Math.max(2, bottom - top),
                  opacity: hovered === null || index === hovered ? 1 : 0.28,
                }}
                transition={transition}
                rx={4}
                className={styles.bar}
                data-total={isTotal(item)}
                data-neutral={isNeutral(item) || undefined}
                data-movement={item.kind}
                data-pnl={isNeutral(item) ? undefined : pnlTone(item.value)}
                data-tone={item.kind === "fees" && item.value !== 0 ? "cost" : undefined}
              />
              <BarValue
                value={item.value}
                x={x(index)}
                y={top - 10}
                dimmed={hovered !== null && index !== hovered}
                visible={width >= 460 || isTotal(item) || index === highlighted}
                format={(value) => format(value, !isTotal(item))}
                reduce={reduce}
              />
            </g>
          );
        })}
        <motion.rect
          data-selection-indicator="true"
          initial={false}
          animate={{ x: x(active) - barWidth / 2, width: barWidth }}
          transition={transition}
          y={bottomY + 6}
          height={2}
          rx={1}
          className={styles.selectionIndicator}
        />
      </svg>
      <div
        role="radiogroup"
        aria-label="Equity movements"
        className={styles.movementButtons}
        onKeyDown={onKey}
        style={{
          left,
          right,
          gridTemplateColumns: `repeat(${movements.length}, minmax(0, 1fr))`,
        }}
      >
        {movements.map((item, index) => (
          <button
            key={item.kind}
            type="button"
            role="radio"
            aria-checked={index === active}
            aria-controls={detailsId}
            aria-label={spoken(item).join(", ")}
            tabIndex={index === active ? 0 : -1}
            data-highlighted={index === highlighted}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            onClick={() => onSelect(index)}
            onFocus={() => onPreview(null)}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") {
                setHovered(index);
                onPreview(index);
              }
            }}
          >
            <span>{MOVEMENTS[item.kind][width < 460 ? "narrow" : "bar"]}</span>
          </button>
        ))}
      </div>
      <p className={styles.srOnly}>
        Axis range {format(min)} to {format(max)}. Use arrow keys to select a movement and explore
        its contributions.
      </p>
    </div>
  );
}

function BarValue({
  value,
  x,
  y,
  dimmed,
  visible,
  format,
  reduce,
}: {
  value: number;
  x: number;
  y: number;
  dimmed: boolean;
  visible: boolean;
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
      animate={{ x, y, opacity: visible ? (dimmed ? 0.42 : 1) : 0 }}
      transition={reduce ? { duration: 0 } : motionTokens.spring.smooth}
      textAnchor="middle"
      className={styles.barValue}
    >
      {label}
    </motion.text>
  );
}

function ContributorRow({
  ref,
  line,
  movement,
  percentOf,
  share,
  reduce,
  onExpand,
}: {
  ref?: Ref<HTMLLIElement>;
  line: Line;
  movement: Movement;
  percentOf?: number;
  share: number;
  reduce: boolean;
  onExpand?: () => void;
}) {
  const present = useIsPresent();
  const neutral = isNeutral(movement);
  const content = (
    <>
      <span className={styles.contributorHeading}>
        <b>{line.label}</b>
        <span className={styles.contributorAmount} data-neutral={neutral || undefined}>
          <AmountCounter
            cents={line.value}
            total={isTotal(movement)}
            neutral={movement.kind !== "fees"}
            percentOf={percentOf}
          />
        </span>
      </span>
      <small>
        <span className={styles.contributorDetail} title={line.detail}>
          {line.detail}
        </span>
      </small>
      <span className={styles.contributionTrack} aria-hidden="true">
        <motion.span
          className={styles.contributionFill}
          data-contribution-fill="true"
          data-neutral={neutral || undefined}
          data-pnl={neutral ? undefined : pnlTone(line.value)}
          data-tone={movement.kind === "fees" && line.value !== 0 ? "cost" : undefined}
          initial={{ scaleX: reduce ? share : 0 }}
          animate={{ scaleX: share }}
          transition={reduce ? { duration: 0 } : motionTokens.spring.smooth}
        />
      </span>
    </>
  );
  return (
    <motion.li
      ref={ref}
      layout={reduce ? false : "position"}
      initial={{ opacity: 0, y: reduce ? 0 : 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: reduce ? 0 : -4 }}
      transition={reduce ? { duration: 0 } : motionTokens.spring.smooth}
      aria-hidden={present ? undefined : true}
      data-contributor={line.id}
      tabIndex={-1}
      data-other={onExpand ? true : undefined}
    >
      {onExpand ? (
        <button
          className={styles.contributorRow}
          type="button"
          tabIndex={present ? 0 : -1}
          aria-label={`Show ${line.detail} contributing to ${MOVEMENTS[movement.kind].label}`}
          aria-expanded={false}
          onClick={onExpand}
        >
          {content}
        </button>
      ) : (
        <div className={styles.contributorRow}>{content}</div>
      )}
    </motion.li>
  );
}
