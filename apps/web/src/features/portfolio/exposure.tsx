"use client";

import { AnimatePresence, motion, useMotionValue } from "motion/react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatedCounter } from "@/components/arc/animated-counter/animated-counter";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { REDUCED_MOTION, useMedia } from "@/lib/use-media";
import styles from "./exposure.module.css";
import {
  CHART_SIZE,
  type ExposureNode,
  exposureArcs,
  hitArc,
  relatedNode,
} from "./exposure-geometry";
import { fullDate, money, type PortfolioView, percent, signedMoney } from "./model";
import { useExposureDrawing } from "./use-exposure-drawing";

const share = (value: number, total: number) =>
  total > 0 ? percent((value / total) * 100) : "0.00%";
const pathLabel = (node: ExposureNode) => (node.side ? `${node.pair} / ${node.label}` : node.label);
function compact(cents: number) {
  const dollars = cents / 100;
  const [scale, suffix] =
    dollars >= 1e12
      ? [1e12, "T"]
      : dollars >= 1e9
        ? [1e9, "B"]
        : dollars >= 1e6
          ? [1e6, "M"]
          : dollars >= 1e3
            ? [1e3, "K"]
            : [1, ""];
  return {
    value: dollars / (scale as number),
    suffix: suffix as string,
    decimals: scale === 1 ? 2 : 1,
  };
}

export function Exposure({ view }: { view: PortfolioView }) {
  const id = useId();
  const reduced = useMedia(REDUCED_MOTION, true);
  const exposure = view.exposure;
  const pairs = useMemo(
    () => exposure.pairs.filter((pair) => pair.grossCents > 0),
    [exposure.pairs],
  );
  const [selection, setSelection] = useState<string | null>(null);
  const selected = pairs.find((pair) => pair.instrument === selection);
  const focus = selected?.instrument ?? null;
  const [hovered, setHovered] = useState<string | null>(null);
  const [inspected, setInspected] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const arcs = useMemo(
    () => exposureArcs(pairs, exposure.grossCents, focus),
    [pairs, exposure.grossCents, focus],
  );
  const allNodes = useMemo(() => arcs.map((arc) => arc.node), [arcs]);
  const active = allNodes.find(
    (node) => node.id === (hovered ?? inspected) && (!focus || node.pair === focus),
  );
  const legend = allNodes.filter((node) => (focus ? node.pair === focus && node.side : !node.side));
  const chart = useRef<HTMLDivElement>(null);
  const layer = useRef<SVGGElement>(null);
  const drawing = useExposureDrawing(layer, arcs, active, reduced, id);
  const tipX = useMotionValue(0);
  const tipY = useMotionValue(0);
  const summary = selected ?? exposure;

  // A live snapshot may remove the selected pair. Other updates keep the current view.
  useEffect(() => {
    if (selection && !selected) {
      setSelection(null);
      setHovered(null);
      setInspected(null);
      setAnnouncement("The selected pair no longer has open exposure. Showing all pairs.");
    }
  }, [selection, selected]);

  const placeTip = (clientX?: number, clientY?: number) => {
    const rect = chart.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(216, rect.width - 16);
    tipX.set(
      Math.max(
        8,
        Math.min(
          rect.width - width - 8,
          clientX === undefined ? (rect.width - width) / 2 : clientX - rect.left + 14,
        ),
      ),
    );
    tipY.set(
      Math.max(8, Math.min(rect.height - 116, clientY === undefined ? 8 : clientY - rect.top + 14)),
    );
  };
  const zoom = (pair: string | null) => {
    setSelection(pair);
    setHovered(null);
    setInspected(null);
    setAnnouncement(
      pair
        ? `${pair}. Inspect Long and Short, or press Escape to return to all pairs.`
        : "Showing all pairs.",
    );
    chart.current?.focus({ preventScroll: true });
  };
  const inspect = (node: ExposureNode) => {
    setHovered(null);
    setInspected(node.id);
    setAnnouncement(
      `${pathLabel(node)}, ${money(node.value)}, ${share(node.value, node.parentValue)} of parent, ${share(node.value, node.totalValue)} of total.`,
    );
    placeTip();
  };
  const activate = (node: ExposureNode) => {
    if (!focus || focus !== node.pair) zoom(node.pair);
    else inspect(node);
  };
  const hit = (event: MouseEvent | PointerEvent) => {
    const rect = chart.current!.getBoundingClientRect();
    const scale = CHART_SIZE / rect.width;
    return hitArc(
      [...drawing.current.values()]
        .filter((entry) => !entry.retired)
        .map((entry) => ({ node: entry.node, geometry: entry.current })),
      (event.clientX - rect.left) * scale - CHART_SIZE / 2,
      (event.clientY - rect.top) * scale - CHART_SIZE / 2,
    );
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") return;
    const node = hit(event);
    setHovered(node?.id ?? null);
    if (node) placeTip(event.clientX, event.clientY);
  };
  const keyDown = (event: KeyboardEvent) => {
    if (["Escape", "Backspace"].includes(event.key)) {
      event.preventDefault();
      if (focus) zoom(null);
      else {
        setInspected(null);
        setHovered(null);
      }
      return;
    }
    if (event.target !== event.currentTarget) return;
    if (["Enter", " "].includes(event.key)) {
      event.preventDefault();
      if (active) activate(active);
      else if (legend[0]) inspect(legend[0]);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key))
      return;
    event.preventDefault();
    setHovered(null);
    if (event.key === "ArrowUp" && active?.side) {
      if (focus) zoom(null);
      else inspect(allNodes.find((node) => node.id === active.pair)!);
      return;
    }
    if (event.key === "ArrowDown" && active && !active.side) {
      const child = allNodes.find(
        (node) => node.pair === active.pair && node.side && node.value > 0,
      );
      if (child) inspect(child);
      return;
    }
    const siblings =
      !focus && active?.side
        ? allNodes.filter((node) => node.pair === active.pair && node.side)
        : legend;
    const index = siblings.findIndex((node) => node.id === active?.id);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? siblings.length - 1
          : index < 0
            ? 0
            : (index +
                (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1) +
                siblings.length) %
              siblings.length;
    if (siblings[next]) inspect(siblings[next]);
  };
  const centerValue = active?.value ?? summary.grossCents;
  const centerLabel = active?.label ?? focus ?? "All pairs";
  const centerDetail = active
    ? `${share(active.value, active.parentValue)} of ${active.side ? "pair" : "total"}`
    : focus
      ? `${share(summary.grossCents, exposure.grossCents)} of total`
      : `${pairs.length} ${pairs.length === 1 ? "pair" : "pairs"}`;
  const textMotion = reduced
    ? { duration: 0 }
    : { duration: motionTokens.duration.fast, ease: motionTokens.ease.standard };
  const reveal = { opacity: 1, y: 0, filter: "blur(0px)" };
  const hidden = {
    opacity: 0,
    y: reduced ? 0 : 4,
    filter: reduced ? "none" : `blur(${motionTokens.blur.subtle}px)`,
  };

  return (
    <section
      className={styles.panel}
      aria-labelledby={`${id}-heading`}
      data-exposure-focus={focus ?? "all"}
    >
      <div className={styles.header}>
        <h2 id={`${id}-heading`}>Open exposure</h2>
        <span>{fullDate(view.current.date)} · Notional USD</span>
      </div>
      <dl
        className={styles.summary}
        aria-label={focus ? `${focus} exposure summary` : "All pairs exposure summary"}
      >
        {[
          ["Gross notional", money(summary.grossCents)],
          ["Net notional", signedMoney(summary.netCents)],
          ["Long", money(summary.longCents), "long"],
          ["Short", money(summary.shortCents), "short"],
        ].map(([label, value, side]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd data-side={side}>{value}</dd>
          </div>
        ))}
      </dl>
      <nav aria-label="Exposure navigation" className={styles.breadcrumb}>
        <motion.button
          type="button"
          layout={!reduced}
          transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
          onClick={() => zoom(null)}
          disabled={!focus}
          aria-current={focus ? undefined : "page"}
        >
          All pairs
        </motion.button>
        <AnimatePresence initial={false}>
          {focus && (
            <motion.span
              key={focus}
              className={styles.crumb}
              layout={!reduced}
              initial={hidden}
              animate={reveal}
              exit={hidden}
              transition={textMotion}
            >
              <span aria-hidden="true">/</span>
              <span aria-current="page">{focus}</span>
            </motion.span>
          )}
        </AnimatePresence>
      </nav>
      <div className={styles.figure}>
        <div
          className={styles.chart}
          ref={chart}
          tabIndex={pairs.length ? 0 : undefined}
          role="group"
          aria-label="Open exposure sunburst"
          aria-describedby={`${id}-instructions`}
          onKeyDown={keyDown}
          onPointerMove={pointerMove}
          onPointerLeave={() => setHovered(null)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setInspected(null);
              setHovered(null);
            }
          }}
          onClick={(event) => {
            const node = hit(event);
            if (node) activate(node);
          }}
        >
          <svg
            viewBox={`0 0 ${CHART_SIZE} ${CHART_SIZE}`}
            aria-hidden="true"
            className={styles.svg}
          >
            {!pairs.length && <circle className={styles.emptyRing} cx="170" cy="170" r="112" />}
            <g ref={layer} className={styles.arcs} transform="translate(170 170)" />
          </svg>
          <button
            type="button"
            className={styles.center}
            disabled={!focus}
            aria-label={
              focus ? "Back to all pairs" : pairs.length ? "All pairs" : "No open positions"
            }
            onClick={(event) => {
              event.stopPropagation();
              zoom(null);
            }}
          >
            {pairs.length ? (
              <>
                <span className={styles.centerLabel}>
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span
                      key={centerLabel}
                      initial={hidden}
                      animate={reveal}
                      exit={hidden}
                      transition={textMotion}
                    >
                      {centerLabel}
                    </motion.span>
                  </AnimatePresence>
                </span>
                <span className={styles.centerValue}>
                  <AnimatedCounter
                    key={reduced ? "still" : "motion"}
                    {...compact(centerValue)}
                    prefix="$"
                    animateOnView={false}
                  />
                </span>
                <span className={styles.centerDetail}>{centerDetail}</span>
                {focus && <span className={styles.back}>Back to all</span>}
              </>
            ) : (
              <span className={styles.empty}>No open positions</span>
            )}
          </button>
          <AnimatePresence>
            {active && (
              <motion.div
                id={`${id}-tooltip`}
                role="tooltip"
                className={styles.tooltip}
                style={{ x: tipX, y: tipY }}
                initial={{ opacity: 0, scale: reduced ? 1 : 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={textMotion}
              >
                <span className={styles.tipPath}>{pathLabel(active)}</span>
                <strong>{money(active.value)}</strong>
                <dl>
                  <div>
                    <dt>Of {active.side ? "pair" : "parent"}</dt>
                    <dd>{share(active.value, active.parentValue)}</dd>
                  </div>
                  <div>
                    <dt>Of total</dt>
                    <dd>{share(active.value, active.totalValue)}</dd>
                  </div>
                </dl>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div
          className={styles.legend}
          role="group"
          aria-label={focus ? `${focus} sides` : "Exposure pairs"}
        >
          {legend.map((node) => (
            <button
              type="button"
              key={node.id}
              className={styles.legendRow}
              data-exposure-legend={node.id}
              data-active={!!active && relatedNode(node, active)}
              data-dimmed={!relatedNode(node, active)}
              onPointerEnter={(event) => {
                if (event.pointerType !== "touch") {
                  setHovered(node.id);
                  placeTip();
                }
              }}
              onPointerLeave={() => setHovered(null)}
              onFocus={(event) => {
                if (event.currentTarget.matches(":focus-visible")) inspect(node);
              }}
              onBlur={() => {
                setInspected(null);
                setHovered(null);
              }}
              onClick={() => activate(node)}
              onKeyDown={(event) => {
                if (["Escape", "Backspace", "ArrowUp"].includes(event.key) && focus) {
                  event.preventDefault();
                  zoom(null);
                } else if (
                  ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(
                    event.key,
                  )
                ) {
                  event.preventDefault();
                  const index = legend.indexOf(node);
                  const next =
                    event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? legend.length - 1
                        : (index +
                            (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1) +
                            legend.length) %
                          legend.length;
                  (
                    event.currentTarget.parentElement?.children[next] as
                      | HTMLButtonElement
                      | undefined
                  )?.focus();
                }
              }}
              aria-label={`${pathLabel(node)}, ${money(node.value)}, ${share(node.value, node.parentValue)}${focus ? ", inspect" : ", zoom into pair"}`}
            >
              <span
                className={styles.dot}
                style={{ "--exposure-color": node.color } as CSSProperties}
                aria-hidden="true"
              />
              <span className={styles.legendName}>{node.label}</span>
              <span className={styles.legendValue}>{money(node.value)}</span>
              <span className={styles.legendShare}>{share(node.value, node.parentValue)}</span>
            </button>
          ))}
          {pairs.length > 0 && (
            <p className={styles.hint}>
              {focus
                ? "Tap a side to inspect · Centre to return"
                : "Select a pair to explore long and short"}
            </p>
          )}
        </div>
      </div>
      <p id={`${id}-instructions`} className={styles.srOnly}>
        Use Left and Right to move between segments, Down to inspect a pair’s sides, Up to return a
        level, Enter or Space to select, and Escape or Backspace to return to all pairs. Exact
        values follow in the exposure table.
      </p>
      <p className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      <div className={styles.srOnly}>
        <table>
          <caption>Open exposure by pair and side</caption>
          <thead>
            <tr>
              <th scope="col">Pair / side</th>
              <th scope="col">Notional USD</th>
              <th scope="col">Share of parent</th>
              <th scope="col">Share of total</th>
            </tr>
          </thead>
          <tbody>
            {allNodes.map((node) => (
              <tr key={node.id}>
                <th scope="row">{pathLabel(node)}</th>
                <td>{money(node.value)}</td>
                <td>{share(node.value, node.parentValue)}</td>
                <td>{share(node.value, node.totalValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
