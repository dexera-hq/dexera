"use client";

import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { clamp, snap } from "@/lib/scale";
import { FOCUS_MINUTES } from "@/lib/ui-preferences";
import styles from "./control-center.module.css";

const { min: MIN, max: MAX, step: STEP } = FOCUS_MINUTES;
/** A full turn is the longest session. */
const DEGREES_PER_MINUTE = 360 / MAX;
/** Past either limit the knob gives way less and less, up to this many minutes. */
const STRETCH = 6;
const RADIUS = 94;

const rubber = (over: number) => Math.sign(over) * STRETCH * (1 - 1 / (Math.abs(over) / 10 + 1));

/** Ticks every five minutes, longer every fifteen, in the dial's 200 unit square. */
const TICKS = Array.from({ length: MAX / STEP }, (_, index) => {
  const angle = (index * STEP * DEGREES_PER_MINUTE * Math.PI) / 180;
  const major = index % 3 === 0;
  const inner = major ? 76 : 80;
  const outer = 86;
  return {
    major,
    x1: 100 + inner * Math.sin(angle),
    y1: 100 - inner * Math.cos(angle),
    x2: 100 + outer * Math.sin(angle),
    y2: 100 - outer * Math.cos(angle),
  };
});

/** The pointer's angle around the dial's center in degrees, clockwise from twelve o'clock. */
function angleOf(event: PointerEvent<HTMLDivElement>, box: DOMRect) {
  const x = event.clientX - (box.left + box.width / 2);
  const y = event.clientY - (box.top + box.height / 2);
  return ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
}

/**
 * A Focus session's length on a dial. Turning the knob counts minutes as it travels, keeps
 * counting across twelve o'clock, resists past the shortest and longest session and settles on
 * five minute steps when let go; a tap jumps to that spot. Arrow keys step five minutes, Page
 * Up and Down fifteen, Home and End go to the limits.
 */
export function SessionDial({
  minutes,
  onChange,
  until,
}: {
  minutes: number;
  onChange: (minutes: number) => void;
  /** The session's end for a length, such as "Until 5:30 PM". */
  until: (minutes: number) => string;
}) {
  const reduced = useReducedMotion();
  const turn = useMotionValue(minutes * DEGREES_PER_MINUTE);
  const arc = useTransform(turn, (degrees) => `${clamp(degrees / 360, 0, 1)} 1`);
  const knob = useTransform(turn, (degrees) => `rotate(${degrees}deg)`);
  const [live, setLive] = useState<number | null>(null);
  const drag = useRef<{ angle: number; raw: number; moved: boolean } | null>(null);
  const shown = live ?? minutes;

  // Lengths set from outside (a mode, a key) spring the knob there.
  useEffect(() => {
    if (drag.current) return;
    const controls = animate(
      turn,
      minutes * DEGREES_PER_MINUTE,
      reduced ? { duration: 0 } : motionTokens.spring.snappy,
    );
    return () => controls.stop();
  }, [minutes, reduced, turn]);

  const settle = (next: number) => {
    if (next !== minutes) onChange(next);
    else
      animate(
        turn,
        next * DEGREES_PER_MINUTE,
        reduced ? { duration: 0 } : motionTokens.spring.snappy,
      );
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const angle = angleOf(event, event.currentTarget.getBoundingClientRect());
    drag.current = { angle, raw: minutes, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    const angle = angleOf(event, event.currentTarget.getBoundingClientRect());
    // The shortest way round from the last angle, so crossing twelve o'clock keeps counting.
    let delta = angle - current.angle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    if (!current.moved && Math.abs(delta) < 2) return;
    current.moved = true;
    current.angle = angle;
    current.raw += delta / DEGREES_PER_MINUTE;
    const inside = clamp(current.raw, MIN, MAX);
    turn.set((inside + rubber(current.raw - inside)) * DEGREES_PER_MINUTE);
    setLive(Math.round(inside));
  };
  const finish = (event: PointerEvent<HTMLDivElement>, tap: boolean) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setLive(null);
    if (!current.moved && tap) {
      const angle = angleOf(event, event.currentTarget.getBoundingClientRect());
      settle(snap(angle / DEGREES_PER_MINUTE || MAX, FOCUS_MINUTES));
      return;
    }
    settle(snap(current.raw, FOCUS_MINUTES));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = {
      ArrowRight: minutes + STEP,
      ArrowUp: minutes + STEP,
      ArrowLeft: minutes - STEP,
      ArrowDown: minutes - STEP,
      PageUp: minutes + STEP * 3,
      PageDown: minutes - STEP * 3,
      Home: MIN,
      End: MAX,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    settle(snap(next, FOCUS_MINUTES));
  };

  return (
    <div
      className={styles.dial}
      role="slider"
      tabIndex={0}
      aria-label="Session length"
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={shown}
      aria-valuetext={`${shown} minutes, ${until(shown).toLowerCase()}`}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
    >
      <svg className={styles.dialSvg} viewBox="0 0 200 200" aria-hidden="true">
        {TICKS.map((tick) => (
          <line
            key={`${tick.x1}-${tick.y1}`}
            className={styles.dialTick}
            data-major={tick.major || undefined}
            x1={tick.x1}
            y1={tick.y1}
            x2={tick.x2}
            y2={tick.y2}
          />
        ))}
        <circle className={styles.dialTrack} cx="100" cy="100" r={RADIUS} />
        <motion.circle
          className={styles.dialArc}
          cx="100"
          cy="100"
          r={RADIUS}
          pathLength={1}
          style={{ strokeDasharray: arc }}
        />
      </svg>
      <motion.div className={styles.dialArm} aria-hidden="true" style={{ transform: knob }}>
        <span className={styles.dialKnob} />
      </motion.div>
      <div className={styles.dialCenter} aria-hidden="true">
        <span className={styles.dialCount}>
          <span>{shown}</span>
          <span className={styles.dialUnit}>min</span>
        </span>
        <span className={styles.dialUntil}>{until(shown)}</span>
      </div>
    </div>
  );
}
