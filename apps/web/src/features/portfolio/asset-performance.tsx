"use client";

import {
  ArrowDownRight01Icon,
  ArrowRight01Icon,
  ArrowUpRight01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  AnimatePresence,
  animate,
  type MotionValue,
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatedCounter } from "@/components/arc/animated-counter/animated-counter";
import { Button } from "@/components/arc/button/button";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Switch } from "@/components/arc/switch/switch";
import { assetCurves, type PortfolioView } from "./analytics";
import styles from "./asset-performance.module.css";
import {
  assetDomain,
  MAX_VISIBLE_ASSETS,
  recentAssetChange,
  visibleAssets,
} from "./asset-performance-data";
import { compactMoney, dayLabel, signedMoney } from "./model";

const SORTS = [
  { value: "pnl", label: "P&L" },
  { value: "recent", label: "7d P&L" },
  { value: "name", label: "Name" },
];
const SCALES = [
  { value: "shared", label: "Shared scale" },
  { value: "independent", label: "Independent" },
];
const x = (index: number, last: number) => 4 + (index / Math.max(1, last)) * 232;
const y = (value: number, low: number, high: number) =>
  96 - ((value - low) / Math.max(1, high - low)) * 88;
function stepPath(values: number[], low: number, high: number) {
  return values
    .map((value, index) =>
      index === 0
        ? `M${x(index, values.length - 1)},${y(value, low, high)}`
        : `H${x(index, values.length - 1)}V${y(value, low, high)}`,
    )
    .join("");
}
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
  onFilter,
}: {
  view: PortfolioView;
  onFilter: (asset: string) => void;
}) {
  const [scale, setScale] = useState("independent");
  const [sort, setSort] = useState("pnl");
  const [dim, setDim] = useState(true);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [cursor, setCursor] = useState<{ date: string; index: number } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const reduce = !!useReducedMotion();
  const id = useId();
  const all = useMemo(() => assetCurves(view), [view]);
  const chosen = visibleAssets(all, selected);
  const series = all
    .filter((s) => chosen.includes(s.asset))
    .sort(
      (a, b) =>
        (sort === "name"
          ? a.asset.localeCompare(b.asset)
          : sort === "recent"
            ? recentAssetChange(b.values).cents - recentAssetChange(a.values).cents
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
  const cursorPosition = useMotionValue(index);
  const wasActive = useRef(false);
  useEffect(() => {
    if (reduce || !active || !wasActive.current) cursorPosition.jump(index);
    else
      animate(cursorPosition, index, {
        ...motionTokens.spring.smooth,
        visualDuration: motionTokens.duration.fast,
      });
    wasActive.current = active;
    return () => cursorPosition.stop();
  }, [active, index, reduce, cursorPosition]);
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
    <section className={styles.panel} aria-labelledby={`${id}-heading`}>
      <div className={styles.heading}>
        <h2 id={`${id}-heading`}>Realized P&L by asset</h2>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="secondary"
              size="sm"
              aria-label={`Choose assets, ${chosen.length} of ${MAX_VISIBLE_ASSETS}`}
            >
              Assets{" "}
              <span className={styles.count}>
                {chosen.length}/{MAX_VISIBLE_ASSETS}
              </span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className={styles.picker} aria-label="Choose assets">
            <p>Select 1 to {MAX_VISIBLE_ASSETS} assets</p>
            <div className={styles.choices}>
              {all.map((s) => {
                const checked = chosen.includes(s.asset);
                return (
                  <Checkbox
                    key={s.asset}
                    label={s.asset}
                    checked={checked}
                    disabled={checked ? chosen.length === 1 : chosen.length >= MAX_VISIBLE_ASSETS}
                    onCheckedChange={(next) => {
                      const value = next
                        ? [...chosen, s.asset].slice(0, MAX_VISIBLE_ASSETS)
                        : chosen.filter((asset) => asset !== s.asset);
                      if (value.length) setSelected(value);
                      setAnnouncement(`${value.length} of ${MAX_VISIBLE_ASSETS} assets selected.`);
                    }}
                  />
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
      </div>
      <div className={styles.controls}>
        <SegmentedControl
          label="Asset order"
          options={SORTS}
          value={sort}
          onValueChange={(next) => {
            setSort(next);
            setAnnouncement(`Sorted by ${SORTS.find((s) => s.value === next)!.label}.`);
          }}
        />
        <SegmentedControl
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
      <div className={styles.readout}>
        <p>
          <time dateTime={date}>
            {dayLabel(date)}, {date.slice(0, 4)}
          </time>
          <span className={styles.meta}>{active ? "UTC" : "Latest"}</span>
        </p>
        <p>
          <span className={styles.meta}>Total</span>
          <strong aria-label={signedMoney(total[index]!)}>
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
      <div
        className={styles.charts}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setCursor(null);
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
          Left and right move one day across every chart. Page up and down move seven days. Home and
          End jump to the start and end. Escape shows the latest values.
        </p>
        <ul
          className={styles.grid}
          style={{ "--asset-columns": Math.min(4, series.length) } as CSSProperties}
        >
          {series.map((s) => {
            const recent = recentAssetChange(s.values);
            const domain = scale === "shared" ? shared : assetDomain(s.values);
            return (
              <motion.li
                key={s.asset}
                layout={reduce ? false : "position"}
                layoutDependency={`${sort}-${chosen.join(",")}`}
                transition={reduce ? { duration: 0 } : motionTokens.spring.smooth}
                className={styles.asset}
                data-asset={s.asset}
                data-flat={recent.flat}
              >
                <motion.div
                  className={styles.assetContent}
                  data-dimmed={dim && recent.flat}
                  initial={false}
                  animate={{ opacity: dim && recent.flat ? 0.65 : 1 }}
                  transition={{ duration: reduce ? 0 : motionTokens.duration.standard }}
                >
                  <div className={styles.assetHeading}>
                    <h3>{s.asset}</h3>
                    <strong title={signedMoney(s.values[index]!)}>
                      {signedMoney(s.values[index]!)}
                    </strong>
                  </div>
                  <p className={styles.trend}>
                    {recent.flat ? (
                      <span className={styles.flat}>Flat</span>
                    ) : (
                      <HugeiconsIcon
                        icon={
                          recent.cents < 0
                            ? ArrowDownRight01Icon
                            : recent.cents > 0
                              ? ArrowUpRight01Icon
                              : ArrowRight01Icon
                        }
                        size={14}
                        aria-hidden="true"
                      />
                    )}
                    <span>{signedMoney(recent.cents)}</span>
                    <span className={styles.meta}>last {recent.days}d</span>
                  </p>
                  <AssetPlot
                    key={view.start.date}
                    values={s.values}
                    total={total}
                    domain={domain}
                    ghost={ghost}
                    cursor={cursorPosition}
                    active={active}
                    select={select}
                    reduce={reduce}
                  />
                  <div className={styles.dates}>
                    <span>{dayLabel(view.start.date)}</span>
                    <span>{dayLabel(view.current.date)}</span>
                  </div>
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
      <div className={styles.srOnly}>
        <table>
          <caption>Asset P&L, {dayLabel(date)}</caption>
          <thead>
            <tr>
              <th scope="col">Asset</th>
              <th scope="col">Net P&L</th>
              <th scope="col">Last 7d P&L</th>
              <th scope="col">Trend</th>
            </tr>
          </thead>
          <tbody>
            {series.map((s) => {
              const recent = recentAssetChange(s.values);
              return (
                <tr key={s.asset}>
                  <th scope="row">{s.asset}</th>
                  <td>{signedMoney(s.values[index]!)}</td>
                  <td>{signedMoney(recent.cents)}</td>
                  <td>
                    {recent.flat
                      ? "Flat"
                      : recent.cents < 0
                        ? "Falling"
                        : recent.cents > 0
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

function AssetPlot({
  values,
  total,
  domain,
  ghost,
  cursor,
  active,
  select,
  reduce,
}: {
  values: number[];
  total: number[];
  domain: { low: number; high: number };
  ghost: { low: number; high: number };
  cursor: MotionValue<number>;
  active: boolean;
  select: (index: number) => void;
  reduce: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.1 });
  const low = useMotionValue(domain.low);
  const high = useMotionValue(domain.high);
  useEffect(() => {
    if (reduce) {
      low.jump(domain.low);
      high.jump(domain.high);
    } else {
      animate(low, domain.low, motionTokens.spring.smooth);
      animate(high, domain.high, motionTokens.spring.smooth);
    }
    return () => {
      low.stop();
      high.stop();
    };
  }, [domain.low, domain.high, low, high, reduce]);
  const line = useTransform(() => stepPath(values, low.get(), high.get()));
  const area = useTransform(
    () => `${line.get()}L236,${y(0, low.get(), high.get())}L4,${y(0, low.get(), high.get())}Z`,
  );
  const baseline = useTransform(() => y(0, low.get(), high.get()));
  const crossX = useTransform(() => x(cursor.get(), values.length - 1));
  // A realized curve holds its value until the closing day; the dot follows that same step.
  const crossY = useTransform(() =>
    y(
      values[Math.max(0, Math.min(values.length - 1, Math.floor(cursor.get() + 0.001)))]!,
      low.get(),
      high.get(),
    ),
  );
  const scrub = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    select(
      Math.round(
        ((((event.clientX - rect.left) / rect.width) * 240 - 4) / 232) * (values.length - 1),
      ),
    );
  };
  return (
    <div ref={ref} className={styles.plot}>
      <svg
        viewBox="0 0 240 104"
        preserveAspectRatio="none"
        aria-hidden="true"
        onPointerMove={(event) => {
          if (event.pointerType === "mouse" || event.buttons) scrub(event);
        }}
        onPointerDown={(event) => {
          if (event.pointerType !== "mouse") event.currentTarget.setPointerCapture(event.pointerId);
          scrub(event);
        }}
      >
        <defs>
          <clipPath id={`${id}-clip`}>
            <motion.rect
              x="0"
              y="0"
              height="104"
              initial={{ width: reduce ? 240 : 0 }}
              animate={{ width: inView ? 240 : 0 }}
              transition={{
                duration: reduce ? 0 : motionTokens.duration.considered,
                ease: [...motionTokens.ease.standard],
              }}
            />
          </clipPath>
        </defs>
        <motion.line x1="4" x2="236" y1={baseline} y2={baseline} className={styles.baseline} />
        <g clipPath={`url(#${id}-clip)`}>
          <path d={stepPath(total, ghost.low, ghost.high)} className={styles.ghostLine} />
          <motion.path d={area} className={styles.area} />
          <motion.path d={line} className={styles.line} data-series="asset" />
        </g>
        <motion.line
          x1={crossX}
          x2={crossX}
          y1="4"
          y2="100"
          className={styles.crosshair}
          animate={{ opacity: active ? 1 : 0 }}
          transition={{ duration: reduce ? 0 : motionTokens.duration.fast }}
        />
        <motion.ellipse cx={crossX} cy={crossY} rx="2.8" ry="2.8" className={styles.dot} />
      </svg>
      <div className={styles.axis} aria-hidden="true">
        <AnimatePresence initial={false}>
          {[domain.low, (domain.low + domain.high) / 2, domain.high].map((value) => (
            <AxisTick key={value} value={value} low={low} high={high} reduce={reduce} />
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

function AxisTick({
  value,
  low,
  high,
  reduce,
}: {
  value: number;
  low: MotionValue<number>;
  high: MotionValue<number>;
  reduce: boolean;
}) {
  const top = useTransform(() => `${(y(value, low.get(), high.get()) / 104) * 100}%`);
  return (
    <motion.span
      style={{ top }}
      initial={{ opacity: reduce ? 1 : 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduce ? 0 : motionTokens.duration.fast }}
    >
      {compactMoney(value)}
    </motion.span>
  );
}
