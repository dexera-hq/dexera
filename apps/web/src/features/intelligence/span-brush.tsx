"use client";

import { type KeyboardEvent, type PointerEvent, useMemo, useRef } from "react";
import { clamp } from "@/lib/scale";
import styles from "./span-brush.module.css";

/** The fewest days the window can hold. */
export const MIN_SPAN_DAYS = 3;

/** How a strip point reads: its time and its value. */
type StripPoint = { at: number; value: number };

const WIDTH = 1000;
const HEIGHT = 40;

/** The whole history as a line around zero, drawn to fill the strip. */
function stripPath(points: readonly StripPoint[]) {
  if (points.length < 2) return { line: "", area: "", zero: HEIGHT / 2 };
  const values = points.map((point) => point.value);
  const top = Math.max(0, ...values);
  const bottom = Math.min(0, ...values);
  const range = top - bottom || 1;
  const pad = 3;
  const y = (value: number) => pad + ((top - value) / range) * (HEIGHT - pad * 2);
  const x = (index: number) => (index / (points.length - 1)) * WIDTH;
  const line = points
    .map(
      (point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`,
    )
    .join("");
  const zero = y(0);
  const area = `${line}L${WIDTH},${zero.toFixed(1)}L0,${zero.toFixed(1)}Z`;
  return { line, area, zero };
}

/** The chart's span as a window over the whole history: a strip with the history drawn small and
 *  the days shown lit, ending today. Dragging or clicking anywhere on the strip moves the window's
 *  start, the marks snap it to 7, 30 or 90 days, and the window's edge is a slider for the keys. */
export function SpanBrush({
  points,
  totalDays,
  days,
  marks,
  named,
  onChange,
}: {
  points: readonly StripPoint[];
  /** How many days the strip holds, at least `MIN_SPAN_DAYS`. */
  totalDays: number;
  days: number;
  /** Spans one click away, those the history holds. */
  marks: readonly number[];
  /** Marks that read as their days; the history's start reads as "All" otherwise. */
  named: readonly number[];
  onChange: (days: number) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const path = useMemo(() => stripPath(points), [points]);
  const toSpan = (value: number) => clamp(Math.round(value), MIN_SPAN_DAYS, totalDays);
  /** Where the window starts, from the left, as a share of the strip. */
  const startAt = (span: number) => `${(1 - span / totalDays) * 100}%`;

  const fromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const box = strip.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const share = clamp((event.clientX - box.left) / box.width, 0, 1);
    onChange(toSpan((1 - share) * totalDays));
  };

  const onKey = (event: KeyboardEvent<HTMLSpanElement>) => {
    // Arrows move the window's start, a day at a time; page keys jump between the marks.
    const larger = [...marks].sort((a, b) => a - b).find((mark) => mark > days);
    const smaller = [...marks].sort((a, b) => b - a).find((mark) => mark < days);
    const next = {
      ArrowLeft: days + 1,
      ArrowDown: days - 1,
      ArrowRight: days - 1,
      ArrowUp: days + 1,
      PageUp: larger ?? totalDays,
      PageDown: smaller ?? MIN_SPAN_DAYS,
      Home: totalDays,
      End: MIN_SPAN_DAYS,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(toSpan(next));
  };

  return (
    <div className={styles.brush}>
      <div
        ref={strip}
        className={styles.strip}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          fromPointer(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) fromPointer(event);
        }}
      >
        <svg
          className={styles.history}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path className={styles.area} d={path.area} />
          <line className={styles.zero} x1={0} x2={WIDTH} y1={path.zero} y2={path.zero} />
          <path className={styles.line} d={path.line} />
        </svg>
        <span className={styles.shade} style={{ width: startAt(days) }} />
        <span className={styles.window} style={{ left: startAt(days) }}>
          <span
            className={styles.edge}
            role="slider"
            tabIndex={0}
            aria-label="Days shown"
            aria-valuemin={MIN_SPAN_DAYS}
            aria-valuemax={totalDays}
            aria-valuenow={days}
            aria-valuetext={`Last ${days} days`}
            onKeyDown={onKey}
          />
        </span>
      </div>
      <div className={styles.marks} role="group" aria-label="Span">
        {marks.map((mark) => (
          <button
            key={mark}
            type="button"
            className={styles.mark}
            style={{ left: startAt(mark) }}
            data-edge={mark === totalDays || undefined}
            aria-pressed={mark === days}
            aria-label={
              mark === totalDays && !named.includes(mark) ? "All days" : `Last ${mark} days`
            }
            onClick={() => onChange(mark)}
          >
            {mark === totalDays && !named.includes(mark) ? "All" : `${mark}D`}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The strip's place in a skeleton, with the row its marks take. */
export function SpanBrushSample() {
  return (
    <div className={styles.brush}>
      <span className={styles.strip} skullet-block="" />
      <span className={styles.marks} />
    </div>
  );
}
