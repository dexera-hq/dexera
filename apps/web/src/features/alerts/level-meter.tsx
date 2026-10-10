"use client";

import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { clamp, snap } from "@/lib/scale";
import styles from "./control-center.module.css";

const SEGMENTS = 28;
/** Pixels a press travels before it counts as a drag rather than a tap. */
const SLOP = 3;
/** Past either end the fill gives way less and less, up to this share of the track. */
const STRETCH = 0.05;

const rubber = (over: number) => Math.sign(over) * STRETCH * (1 - 1 / (Math.abs(over) * 4 + 1));

/**
 * A level as a row of segments, like a hardware meter. A drag moves the fill 1:1 from where it
 * was grabbed and gives way past either end; a tap jumps to that spot; the arrow keys, Page Up
 * and Down, Home and End step it. It is one slider to assistive technology. `onCommit` runs
 * once a drag or tap ends or a key changes the value, for work too heavy for every step.
 * `control` sits before the label, such as a button that mutes; `muted` dims the fill.
 */
export function LevelMeter({
  label,
  control,
  muted = false,
  value,
  min,
  max,
  step,
  format,
  onChange,
  onCommit,
}: {
  label: string;
  control: ReactNode;
  muted?: boolean;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
}) {
  const id = useId();
  const reduced = useReducedMotion();
  const track = useRef<HTMLDivElement>(null);
  const ratio = (value - min) / (max - min);
  const fill = useMotionValue(ratio);
  const clip = useTransform(fill, (shown) => `inset(0 ${(1 - shown) * 100}% 0 0)`);
  const drag = useRef<{ x: number; from: number; moved: boolean; value: number } | null>(null);
  const [held, setHeld] = useState(false);

  // Values that do not come from a drag (a tap, a key, the cookie) spring the fill there.
  useEffect(() => {
    if (drag.current?.moved) return;
    const controls = animate(fill, ratio, reduced ? { duration: 0 } : motionTokens.spring.snappy);
    return () => controls.stop();
  }, [fill, ratio, reduced]);

  const onSteps = (next: number) => snap(next, { min, max, step });
  const width = () => track.current?.getBoundingClientRect().width || 1;
  const change = (next: number) => {
    if (drag.current) drag.current.value = next;
    if (next !== value) onChange(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, from: ratio, moved: false, value };
    setHeld(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    const dx = event.clientX - current.x;
    if (!current.moved && Math.abs(dx) < SLOP) return;
    current.moved = true;
    const raw = current.from + dx / width();
    const inside = clamp(raw, 0, 1);
    fill.set(inside + rubber(raw - inside));
    change(onSteps(min + inside * (max - min)));
  };
  const finish = (event: PointerEvent<HTMLDivElement>, tap: boolean) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setHeld(false);
    let next = current.value;
    if (!current.moved && tap) {
      const box = event.currentTarget.getBoundingClientRect();
      next = onSteps(min + ((event.clientX - box.left) / box.width) * (max - min));
      if (next !== value) onChange(next);
    } else {
      animate(
        fill,
        (next - min) / (max - min),
        reduced ? { duration: 0 } : motionTokens.spring.snappy,
      );
    }
    onCommit?.(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = {
      ArrowRight: value + step,
      ArrowUp: value + step,
      ArrowLeft: value - step,
      ArrowDown: value - step,
      PageUp: value + step * 4,
      PageDown: value - step * 4,
      Home: min,
      End: max,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const snapped = onSteps(next);
    if (snapped !== value) onChange(snapped);
    onCommit?.(snapped);
  };

  const segments = Array.from({ length: SEGMENTS }, (_, index) => (
    // Segments are positions on the meter, never reordered.
    <span key={index} />
  ));

  return (
    <div className={styles.meter}>
      <div className={styles.meterHead}>
        {control}
        <span className={styles.meterLabel} id={`${id}-label`}>
          {label}
        </span>
        <span className={styles.meterValue} aria-hidden="true">
          {format(value)}
        </span>
      </div>
      <motion.div
        ref={track}
        className={styles.meterTrack}
        data-muted={muted || undefined}
        role="slider"
        tabIndex={0}
        aria-labelledby={`${id}-label`}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={format(value)}
        animate={{ scaleY: held && !reduced ? 1.1 : 1 }}
        transition={motionTokens.spring.snappy}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => finish(event, true)}
        onPointerCancel={(event) => finish(event, false)}
      >
        <span className={styles.segments} aria-hidden="true">
          {segments}
        </span>
        <motion.span
          className={styles.segments}
          data-fill
          aria-hidden="true"
          style={{ clipPath: clip }}
        >
          {segments}
        </motion.span>
      </motion.div>
    </div>
  );
}
