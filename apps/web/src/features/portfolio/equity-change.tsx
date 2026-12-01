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
import type { PortfolioView } from "./analytics";
import { pnlTone } from "./colors";
import styles from "./equity-change.module.css";
import { type EquityContributor, type EquityMovement, equityDomain } from "./equity-movements";
import { compactMoney, dayLabel, money, percent, signedMoney, type Trade } from "./model";
import controls from "./view-controls.module.css";

type Movement = EquityMovement;
type OpenTrade = (trade: Trade, trigger: HTMLButtonElement) => void;
const UNITS = [
  { value: "usd", label: "USD" },
  { value: "percent", label: "% of start" },
];
const TOP = 32;
const LEFT = 52;
const RIGHT = 12;

function countLabel(item: Movement) {
  const count = item.entries.length;
  if (!item.entries.some((entry) => entry.trade)) {
    return item.entries.some((entry) => entry.market)
      ? `${count} ${count === 1 ? "market" : "markets"}`
      : item.key === "start" || item.key === "end"
        ? `${count} ${count === 1 ? "component" : "components"}`
        : "";
  }
  return `${count} ${item.total ? "components" : count === 1 ? "trade" : "trades"}`;
}
/** Balances, and money that came or went, are neither gains nor losses. */
const isNeutral = (item: Movement) => item.total || item.key === "transfers";
function amountLabel(item: Movement) {
  return item.total ? money(item.value) : signedMoney(item.value);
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

export function EquityChange({
  view,
  onOpenTrade,
}: {
  view: PortfolioView;
  onOpenTrade: OpenTrade;
}) {
  const [pinned, setActive] = useState(1);
  const [preview, setPreview] = useState<number | null>(null);
  const [unit, setUnit] = useState("usd");
  const [expanded, setExpanded] = useState<string | null>(null);
  const reduce = !!useReducedMotion();
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const focusExpanded = useRef(false);
  const movements = view.movements;
  // A period that is less known has fewer movements.
  const active = Math.min(pinned, movements.length - 1);
  const insights = view.insights;
  const result = view.resultCents;
  const transfers = view.wallets?.transfersCents ?? null;
  const chartUnit = view.start.equityCents > 0 ? unit : "usd";
  const percentOf = chartUnit === "percent" ? view.start.equityCents : undefined;
  const selected = movements[Math.min(preview ?? active, movements.length - 1)]!;
  const entries = selected.total
    ? selected.entries
    : [...selected.entries].sort(
        (a, b) => Math.abs(b.value) - Math.abs(a.value) || a.id.localeCompare(b.id),
      );
  const entryKey = `${selected.key}-${view.start.date}-${view.current.date}`;
  const remainder = entries.slice(5);
  const magnitude = entries.reduce((sum, entry) => sum + Math.abs(entry.value), 0);
  const other: EquityContributor = {
    id: "other",
    label: entries.some((entry) => entry.market) ? "Other markets" : "Other trades",
    detail: `${remainder.length} ${remainder.length === 1 ? "trade" : "trades"}`,
    value: remainder.reduce((sum, entry) => sum + entry.value, 0),
  };
  const visibleEntries =
    entries.length > 6 && expanded !== entryKey ? [...entries.slice(0, 5), other] : entries;
  const startYear = view.start.date.slice(0, 4);
  const endYear = view.current.date.slice(0, 4);
  const range = `${dayLabel(view.start.date)}${startYear === endYear ? "" : `, ${startYear}`} – ${dayLabel(view.current.date)}, ${endYear}`;
  const firstOtherId = remainder[0]?.id;
  const tradeNoun = selected.entries.length === 1 ? "trade" : "trades";
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [selected.key, view.start.date]);
  useEffect(() => {
    if (!focusExpanded.current || expanded !== entryKey || !firstOtherId) return;
    focusExpanded.current = false;
    const row = Array.from(
      list.current?.querySelectorAll<HTMLElement>("[data-contributor]") ?? [],
    ).find((node) => node.dataset.contributor === firstOtherId);
    (row?.querySelector<HTMLButtonElement>("button") ?? row)?.focus();
  }, [expanded, entryKey, firstOtherId]);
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
            {result !== null && result !== 0 && (
              <HugeiconsIcon
                icon={result > 0 ? ArrowUpRight01Icon : ArrowDownRight01Icon}
                size={16}
                data-pnl={pnlTone(result)}
                aria-hidden="true"
              />
            )}
            {result !== null && <AmountCounter cents={result} />}
            {view.start.equityCents > 0 &&
              view.changePct !== null &&
              result === view.changeCents && (
                <span data-pnl={pnlTone(view.changeCents)}>
                  <AnimatedCounter
                    value={Math.abs(view.changePct)}
                    prefix={view.changeCents < 0 ? "−" : view.changeCents > 0 ? "+" : ""}
                    suffix="%"
                    decimals={2}
                  />
                </span>
              )}
            <span className={styles.range}>
              {view.demo ? "" : "P&L "}since {dayLabel(view.start.date)}
            </span>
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
              {insights.feesToGainsPct === null ? (
                <span aria-label="Unavailable">—</span>
              ) : (
                <span data-pnl={insights.feesToGainsPct > 0 ? "negative" : "neutral"}>
                  <AnimatedCounter value={insights.feesToGainsPct} suffix="%" decimals={2} />
                </span>
              )}
            </dd>
            {insights.feesToGainsPct === null && (
              <dd className={styles.metricContext}>
                {view.demo || movements.some((item) => item.key === "gains")
                  ? "No gross realized gains"
                  : "Not wholly known for this period"}
              </dd>
            )}
          </div>
          {view.demo && (
            <div>
              <dt>
                <InsightLabel
                  label="Unrealized contribution"
                  explanation="(Ending unrealized P&L − starting unrealized P&L) ÷ (ending equity − starting equity) × 100"
                />
              </dt>
              <dd>
                {insights.unrealizedSharePct === null ? (
                  <span aria-label="Unavailable">—</span>
                ) : (
                  <AnimatedCounter
                    value={Math.abs(insights.unrealizedSharePct)}
                    prefix={insights.unrealizedSharePct < 0 ? "−" : ""}
                    suffix="%"
                    decimals={2}
                  />
                )}
              </dd>
              {insights.unrealizedSharePct === null && (
                <dd className={styles.metricContext}>
                  {insights.changeCents < 0
                    ? "Unavailable when equity declines"
                    : "No net equity change"}
                </dd>
              )}
            </div>
          )}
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
          aria-label={`${selected.label} details`}
          aria-description={percentOf === undefined ? undefined : "Percentages of starting equity."}
        >
          <div className={styles.detailHeading}>
            <div className={styles.detailTitle}>
              <span
                className={styles.movementDot}
                data-neutral={isNeutral(selected) || undefined}
                data-pnl={isNeutral(selected) ? undefined : pnlTone(selected.value)}
                data-tone={selected.key === "fees" && selected.value !== 0 ? "cost" : undefined}
                aria-hidden="true"
              />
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
            <div className={styles.subtotal} data-neutral={isNeutral(selected) || undefined}>
              <AmountCounter
                cents={selected.value}
                total={selected.total}
                neutral={selected.key !== "fees"}
                percentOf={percentOf}
              />
            </div>
          </div>
          <p className={styles.detailCount}>
            {!selected.total && !selected.entries.some((entry) => entry.trade) ? (
              selected.entries.some((entry) => entry.market) ? (
                "By market"
              ) : (
                selected.description
              )
            ) : (
              <>
                <AnimatedCounter value={selected.entries.length} />{" "}
                {selected.total
                  ? "balance components"
                  : selected.key === "gains"
                    ? `${tradeNoun} closed in profit`
                    : selected.key === "losses"
                      ? `${tradeNoun} closed at a loss`
                      : selected.key === "fees"
                        ? `${tradeNoun} with fees paid`
                        : `${tradeNoun} with open P&L changes`}
              </>
            )}
          </p>
          <p className={styles.srOnly}>{selected.description}</p>
          <motion.ul
            ref={list}
            layoutScroll
            className={styles.tradeList}
            data-expanded={expanded === entryKey}
          >
            <AnimatePresence initial={false} mode="popLayout">
              {visibleEntries.map((entry) => (
                <ContributorRow
                  key={entry.id}
                  entry={entry}
                  movement={selected}
                  percentOf={percentOf}
                  share={
                    magnitude === 0
                      ? 0
                      : (entry.id === "other"
                          ? remainder.reduce((sum, item) => sum + Math.abs(item.value), 0)
                          : Math.abs(entry.value)) / magnitude
                  }
                  reduce={reduce}
                  onOpenTrade={openTrade}
                  onExpand={
                    entry.id === "other"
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
              <tr key={item.key}>
                <th scope="row">{item.label}</th>
                <td>{amountLabel(item)}</td>
                <td>
                  {view.start.equityCents > 0
                    ? percent((item.value / view.start.equityCents) * 100)
                    : "Not available"}
                </td>
                <td>{countLabel(item)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p role="status">
          {movements[active]!.label}. {amountLabel(movements[active]!)}.{" "}
          {countLabel(movements[active]!)}.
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
        aria-label={`Equity waterfall, ${range}. ${movements.map((item) => `${item.label} ${amountLabel(item)}`).join(", ")}.`}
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
                  x: x(index) - barWidth / 2,
                  y: top,
                  width: barWidth,
                  height: Math.max(2, bottom - top),
                  opacity: hovered === null || index === hovered ? 1 : 0.28,
                }}
                transition={transition}
                rx={4}
                className={styles.bar}
                data-total={item.total}
                data-neutral={isNeutral(item) || undefined}
                data-movement={item.key}
                data-pnl={isNeutral(item) ? undefined : pnlTone(item.value)}
                data-tone={item.key === "fees" && item.value !== 0 ? "cost" : undefined}
              />
              <BarValue
                value={item.value}
                x={x(index)}
                y={top - 10}
                dimmed={hovered !== null && index !== hovered}
                visible={width >= 460 || item.total || index === highlighted}
                format={(value) => format(value, !item.total)}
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
            key={item.key}
            type="button"
            role="radio"
            aria-checked={index === active}
            aria-controls={detailsId}
            aria-label={`${item.label}, ${amountLabel(item)}, ${countLabel(item)}`}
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
            <span>
              {item.key === "start"
                ? "Start"
                : item.key === "end"
                  ? "End"
                  : item.key === "fees"
                    ? "Fees"
                    : item.key === "gains"
                      ? "Gains"
                      : item.key === "losses"
                        ? "Losses"
                        : item.key === "unrealized"
                          ? width < 460
                            ? "Latent"
                            : "Unrealized change"
                          : item.key === "transfers"
                            ? width < 460
                              ? "In/out"
                              : "Transfers"
                            : item.key === "funding"
                              ? width < 460
                                ? "Fund."
                                : "Funding"
                              : "Other"}
            </span>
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
  entry,
  movement,
  percentOf,
  share,
  reduce,
  onOpenTrade,
  onExpand,
}: {
  ref?: Ref<HTMLLIElement>;
  entry: EquityContributor;
  movement: Movement;
  percentOf?: number;
  share: number;
  reduce: boolean;
  onOpenTrade: OpenTrade;
  onExpand?: () => void;
}) {
  const present = useIsPresent();
  const neutral = movement.key === "transfers" || (movement.total && entry.id === "cash");
  const content = (
    <>
      <span className={styles.contributorHeading}>
        <b>{entry.label}</b>
        <span className={styles.contributorAmount} data-neutral={neutral || undefined}>
          <AmountCounter
            cents={entry.value}
            total={movement.total && entry.id === "cash"}
            neutral={movement.key !== "fees"}
            percentOf={percentOf}
          />
        </span>
      </span>
      <small>
        <span className={styles.contributorDetail} title={entry.detail}>
          {entry.detail}
        </span>
        {entry.trade && (
          <span className={styles.side} data-side={entry.trade.side}>
            {" "}
            · {entry.trade.side}
          </span>
        )}
      </small>
      <span className={styles.contributionTrack} aria-hidden="true">
        <motion.span
          className={styles.contributionFill}
          data-contribution-fill="true"
          data-neutral={neutral || undefined}
          data-pnl={neutral ? undefined : pnlTone(entry.value)}
          data-tone={movement.key === "fees" && entry.value !== 0 ? "cost" : undefined}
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
      data-contributor={entry.id}
      tabIndex={-1}
      data-other={onExpand ? true : undefined}
    >
      {onExpand ? (
        <button
          className={styles.contributorRow}
          type="button"
          tabIndex={present ? 0 : -1}
          aria-label={`Show ${entry.detail} contributing to ${movement.label}`}
          aria-expanded={false}
          onClick={onExpand}
        >
          {content}
        </button>
      ) : entry.trade?.exit ? (
        <button
          className={styles.contributorRow}
          type="button"
          tabIndex={present ? 0 : -1}
          aria-label={`Inspect ${entry.trade.id} ${movement.label}`}
          onClick={(event) => onOpenTrade(entry.trade!, event.currentTarget)}
        >
          {content}
        </button>
      ) : (
        <div className={styles.contributorRow}>{content}</div>
      )}
    </motion.li>
  );
}
