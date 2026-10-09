// Ported from bloub (https://github.com/jeremy-prt/bloub), MIT, Copyright (c) 2026 Jérémy Perret.
// A React client of the bloub engine, replacing upstream's BloubBot.vue. No customizer, no
// montage player: the caller sets the state and expression, and the colors come from tokens.
"use client";

import { useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import styles from "./bloub-avatar.module.css";
import { useDwell } from "./dwell";
import type { DotRender } from "./engine/decor";
import { BotEngine, type BotFrame } from "./engine/engine";
import { EXPRESSION_BY_ID, type ExpressionId } from "./engine/expressions";
import { arrivalAt, lookTarget, TURN_TIME } from "./engine/gaze";
import { PROFILES } from "./engine/profiles";
import { POSES, STATE_BY_ID, type StateId } from "./engine/states";
import { usePlayful } from "./playful";

export type { ExpressionId } from "./engine/expressions";
export type { StateId as BloubState } from "./engine/states";

/** The resting ball's radius, in viewBox units; everything else is a fraction of it. */
const R = 100;
/** Half the viewBox: the ball fills the box, and rings and dots overflow it (`overflow: visible`). */
const HALF = 104;

/** Dexera's assistant is a hexagon: upstream's measured profile, point up, rounded corners. */
const BODY = PROFILES.hexagon;

/** A gaze target in the same terms as the pointer: -1 to 1 from the avatar's centre. */
export type LookPoint = { nx: number; ny: number };

export type BloubAvatarProps = {
  /** Rendered size in pixels; the ball fills it. */
  size: number;
  state?: StateId;
  /** The resting face, worn by states that have one (`idle`, `swirl`). */
  expression?: ExpressionId;
  /** The eyes follow the pointer while the state wears the resting face. */
  follow?: boolean;
  /** A fixed point to look at, which wins over the pointer. */
  lookAt?: LookPoint | null;
  /** Renders a single frame of the state with no animation loop. */
  still?: boolean;
  /**
   * Each state shows for at least this long, in milliseconds; when the hold ends the avatar
   * enters only the latest state asked for. Keeps quick changes from flickering.
   */
  minDwell?: number;
  /**
   * At rest (`idle`, once the hold is over), plays a random act every few seconds: a wink, a
   * swirl, a burst, a change of mood. Without it a resting avatar only blinks and drifts.
   */
  playful?: boolean;
  /** Accessible name; without one the avatar is decorative. */
  label?: string;
  className?: string;
};

function stillFrame(state: StateId, expression: ExpressionId): BotFrame {
  const engine = new BotEngine(R, state, EXPRESSION_BY_ID.get(expression) ?? null, BODY);
  return engine.sample(POSES[state]);
}

/**
 * The assistant's animated avatar. While it is on screen a frame loop samples the engine;
 * still avatars, hidden ones and reduced motion draw one frame.
 */
export function BloubAvatar({
  size,
  state: requested = "idle",
  expression: requestedExpression = "neutral",
  follow = false,
  lookAt = null,
  still = false,
  minDwell = 2000,
  playful = false,
  label,
  className,
}: BloubAvatarProps) {
  const reduced = useReducedMotion() ?? false;
  const animate = !still && !reduced;
  const held = useDwell(requested, minDwell);
  const act = usePlayful(playful && animate && held === "idle");
  // A still frame shows the state asked for: there is nothing to flicker.
  const state = animate ? (act?.state ?? held) : requested;
  const expression = (animate ? act?.expression : undefined) ?? requestedExpression;
  const uid = `bloub-${useId().replace(/[^\w-]/g, "")}`;
  const svg = useRef<SVGSVGElement>(null);
  const engine = useRef<BotEngine | null>(null);
  const clock = useRef(0);
  const [frame, setFrame] = useState<BotFrame>(() => stillFrame(state, expression));

  // The latest props, read by the frame loop without restarting it.
  const live = useRef({ state, expression, follow, lookAt });
  live.current = { state, expression, follow, lookAt };

  useEffect(() => {
    if (!animate) setFrame(stillFrame(state, expression));
  }, [animate, state, expression]);

  // Dated setters only: the engine stays a pure function of time.
  useEffect(() => {
    engine.current?.setState(state, clock.current);
  }, [state]);
  useEffect(() => {
    engine.current?.setExpression(EXPRESSION_BY_ID.get(expression) ?? null, clock.current);
  }, [expression]);

  useEffect(() => {
    if (!animate) return;
    const bot =
      engine.current ??
      new BotEngine(
        R,
        live.current.state,
        EXPRESSION_BY_ID.get(live.current.expression) ?? null,
        BODY,
      );
    engine.current = bot;
    let raf = 0;
    let last = 0;
    let visible = true;
    let pointer: { x: number; y: number } | null = null;
    let aiming = false;
    let aimSince = 0;

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "touch") pointer = { x: event.clientX, y: event.clientY };
    };
    const onPointerLeave = () => {
      pointer = null;
    };
    window.addEventListener("pointermove", onPointerMove);
    document.documentElement.addEventListener("pointerleave", onPointerLeave);

    const release = () => {
      if (!aiming) return;
      bot.setLook(null, clock.current, TURN_TIME);
      aiming = false;
    };

    const aim = () => {
      const { follow: tracking, lookAt: point, state: id } = live.current;
      if ((!tracking && !point) || !STATE_BY_ID.get(id)?.baseFace) return release();
      const box = svg.current?.getBoundingClientRect();
      // A box with no area would turn the normalisation into 0 / 0.
      if (!box || box.width === 0 || box.height === 0) return;
      if (!aiming) aimSince = clock.current;
      const halfWidth = Math.max(1, window.innerWidth / 2);
      const halfHeight = Math.max(1, window.innerHeight / 2);
      const target = point ?? {
        nx: pointer ? (pointer.x - (box.left + box.width / 2)) / halfWidth : 0,
        ny: pointer ? (pointer.y - (box.top + box.height / 2)) / halfHeight : 0,
      };
      bot.setLook(
        lookTarget({
          ...target,
          arrival: arrivalAt(clock.current - aimSince),
          pointer: point !== null || pointer !== null,
        }),
        clock.current,
      );
      aiming = true;
    };

    const tick = (ms: number) => {
      raf = requestAnimationFrame(tick);
      clock.current += last ? Math.min((ms - last) / 1000, 0.064) : 0;
      last = ms;
      aim();
      setFrame(bot.sample(clock.current));
    };

    const start = () => {
      if (raf) return;
      last = 0;
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };

    // Off screen, for instance in a hidden tab panel, the loop rests.
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
      if (visible) start();
      else stop();
    });
    if (svg.current) observer.observe(svg.current);
    start();

    return () => {
      stop();
      observer.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [animate]);

  const dot = (item: DotRender, key: string) => {
    // Depth haze fades particles into whatever is behind the avatar.
    const fill =
      item.depth === undefined
        ? undefined
        : `color-mix(in oklch, var(--bloub-color) ${Math.round(item.depth * 100)}%, transparent)`;
    return item.d ? (
      <path
        key={key}
        d={item.d}
        opacity={item.opacity}
        style={fill ? { fill } : undefined}
        transform={`translate(${item.x} ${item.y}) rotate(${item.rot ?? 0}) scale(${R})`}
      />
    ) : (
      <circle
        key={key}
        cx={item.x}
        cy={item.y}
        r={item.r}
        opacity={item.opacity}
        style={fill ? { fill } : undefined}
      />
    );
  };

  return (
    <svg
      ref={svg}
      width={size}
      height={size}
      viewBox={`${-HALF} ${-HALF} ${HALF * 2} ${HALF * 2}`}
      className={`${styles.root} ${className ?? ""}`}
      data-state={state}
      data-expression={expression}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <defs>
        {/* The eyes are holes in the body, so they clip themselves at the silhouette. */}
        <mask
          id={`${uid}-mask`}
          maskUnits="userSpaceOnUse"
          x={-HALF * 2}
          y={-HALF * 2}
          width={HALF * 4}
          height={HALF * 4}
        >
          <path d={frame.bodyPath} fill="#fff" />
          {frame.eyes.map((eye, i) => (
            <path key={i} d={eye.d} transform={eye.matrix} opacity={eye.alpha} fill="#000" />
          ))}
          {frame.notch && (
            <circle cx={frame.notch.x} cy={frame.notch.y} r={frame.notch.r} fill="#000" />
          )}
        </mask>
        {/* SVG stop-color does not resolve var() as an attribute, so the stops use style. */}
        <linearGradient
          id={`${uid}-body`}
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1={-R}
          x2="0"
          y2={R}
        >
          <stop offset="0" style={{ stopColor: "var(--bloub-highlight)" }} />
          <stop offset="1" style={{ stopColor: "var(--bloub-color)" }} />
        </linearGradient>
        {frame.arcs.map((arc) => (
          <linearGradient
            key={arc.id}
            id={`${uid}-${arc.id}`}
            gradientUnits="userSpaceOnUse"
            x1={arc.grad.x1}
            y1={arc.grad.y1}
            x2={arc.grad.x2}
            y2={arc.grad.y2}
          >
            <stop offset="0" style={{ stopColor: "var(--bloub-highlight)" }} />
            <stop offset="0.5" style={{ stopColor: "var(--bloub-color)" }} />
            <stop offset="1" style={{ stopColor: "var(--bloub-highlight)" }} />
          </linearGradient>
        ))}
      </defs>

      {/* back halves of the orbits: drawn before the body, which hides them */}
      <g className={styles.arcs}>
        {frame.arcs.map((arc) => (
          <path
            key={`b${arc.id}`}
            d={arc.back}
            stroke={`url(#${uid}-${arc.id})`}
            strokeWidth={arc.width}
            opacity={arc.opacity}
          />
        ))}
      </g>

      {frame.dotsBehind && (
        <g className={styles.dots}>{frame.dots.map((item, i) => dot(item, `b${i}`))}</g>
      )}

      <g opacity={frame.bodyAlpha}>
        {/* An opaque backing in the eye color: through the holes it is what the eyes show. */}
        <path d={frame.bodyPath} className={styles.eyes} />
        <g mask={`url(#${uid}-mask)`}>
          <rect
            x={-HALF * 2}
            y={-HALF * 2}
            width={HALF * 4}
            height={HALF * 4}
            fill={`url(#${uid}-body)`}
          />
        </g>
      </g>

      {!frame.dotsBehind && (
        <g className={styles.dots}>{frame.dots.map((item, i) => dot(item, `f${i}`))}</g>
      )}

      {frame.notif && (
        <circle
          cx={frame.notif.x}
          cy={frame.notif.y}
          r={frame.notif.r}
          className={styles.notification}
        />
      )}

      {/* front halves of the orbits */}
      <g className={styles.arcs}>
        {frame.arcs.map((arc) => (
          <path
            key={`f${arc.id}`}
            d={arc.front}
            stroke={`url(#${uid}-${arc.id})`}
            strokeWidth={arc.width}
            opacity={arc.opacity}
          />
        ))}
      </g>
    </svg>
  );
}
