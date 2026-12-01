"use client";

import type { Wallet } from "@dexera/api-client";
import { SignatureIcon } from "@hugeicons/core-free-icons";
import { useReducedMotion } from "motion/react";
import {
  type ComponentProps,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
} from "react";
import { Icon } from "@/components/icon/icon";
import styles from "./card.module.css";
import { drawn, HEIGHT, inkOf, POINTER, type Shape, shapeOf, stroke, WIDTH } from "./engraving";
import { shortAddress } from "./provider";

/** What a card that is nobody's yet is engraved from. */
export const BLANK = "blank";
/** How quickly the lines follow, per second. */
const FOLLOW = 7;
const SETTLED = 0.02;

const FLAT = drawn(shapeOf(BLANK, 0));

type Face = {
  /** What the engraving is drawn from, as shown on the card. */
  seed: string;
  /** Whether the lines are bent into the engraving, or lie flat. */
  formed?: boolean;
  /** How much of it is inked, in percent: how much of the history was read. */
  inked?: number;
};

const inkStyle = (seed: string, inked: number) =>
  ({
    "--ink": `var(--chart-line-${inkOf(seed)})`,
    "--uninked": `${100 - Math.min(100, Math.max(0, inked))}%`,
  }) as CSSProperties;

/** A wallet drawn as a card. It moves only while something changes, or while `waiting`. */
export function WalletCard({
  seed,
  formed = true,
  inked = 0,
  waiting = false,
  signature = "none",
  signing = false,
  onSign,
  top,
  foot,
  className = "",
}: Face & {
  /** The lines keep moving: something is being waited for. */
  waiting?: boolean;
  /** An empty line to sign on, or the pen stroke on it. */
  signature?: "none" | "asked" | "given";
  /** The line is there to be signed on; without `onSign`, not just now. */
  signing?: boolean;
  onSign?: (() => void) | undefined;
  top?: ReactNode;
  foot?: ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion() ?? false;
  const card = useRef<HTMLDivElement>(null);
  const plain = useRef<SVGPathElement>(null);
  const ink = useRef<SVGPathElement>(null);
  const now = useRef<Shape>(shapeOf(seed, 0));
  const goal = useRef<Shape>(now.current);
  const phase = useRef(0);
  const wake = useRef(() => {});

  useEffect(() => {
    const [, x = 0, y = 0, strength = 0] = goal.current;
    goal.current = shapeOf(seed, formed ? 1 : 0);
    goal.current.splice(POINTER, 3, x, y, strength);
    let frame = 0;
    let last = 0;
    const draw = () => {
      const path = drawn(now.current, phase.current);
      plain.current?.setAttribute("d", path);
      ink.current?.setAttribute("d", path);
    };
    const step = (time: number) => {
      const passed = last ? Math.min(time - last, 50) / 1000 : 1 / 60;
      last = time;
      const share = 1 - Math.exp(-passed * FOLLOW);
      let moving = waiting;
      now.current = now.current.map((value, index) => {
        const to = goal.current[index] ?? value;
        if (Math.abs(to - value) < SETTLED) return to;
        moving = true;
        return value + (to - value) * share;
      });
      if (waiting) phase.current += passed * 2.4;
      else if (phase.current !== 0) {
        // Back to rest the short way round, so the engraving is the same every time.
        const rest = Math.round(phase.current / (2 * Math.PI)) * 2 * Math.PI;
        phase.current += (rest - phase.current) * share;
        if (Math.abs(rest - phase.current) < SETTLED) phase.current = 0;
        else moving = true;
      }
      draw();
      frame = moving ? requestAnimationFrame(step) : 0;
      if (!frame) last = 0;
    };
    wake.current = () => {
      if (!frame && !reduced) frame = requestAnimationFrame(step);
    };
    if (reduced) {
      now.current = [...goal.current];
      phase.current = 0;
      draw();
    } else wake.current();
    return () => {
      cancelAnimationFrame(frame);
      wake.current = () => {};
    };
  }, [seed, formed, waiting, reduced]);

  const follow = (event: PointerEvent) => {
    if (reduced || event.pointerType !== "mouse" || !card.current) return;
    const box = card.current.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    goal.current.splice(POINTER, 3, x * WIDTH, y * HEIGHT, 1);
    card.current.style.setProperty("--turn-x", `${(0.5 - y) * 7}deg`);
    card.current.style.setProperty("--turn-y", `${(x - 0.5) * 7}deg`);
    wake.current();
  };
  const leave = () => {
    goal.current[POINTER + 2] = 0;
    card.current?.style.removeProperty("--turn-x");
    card.current?.style.removeProperty("--turn-y");
    wake.current();
  };

  return (
    <div
      ref={card}
      className={`${styles.card} ${className}`}
      style={inkStyle(seed, inked)}
      onPointerMove={follow}
      onPointerLeave={leave}
    >
      <svg
        className={styles.engraving}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        data-sensitive=""
      >
        <path ref={plain} className={styles.plain} d={FLAT} />
        <path ref={ink} className={styles.ink} d={FLAT} />
      </svg>
      {signature !== "none" && (
        <svg
          className={styles.signature}
          viewBox="0 0 120 44"
          aria-hidden="true"
          data-state={signature}
          data-sensitive=""
        >
          <path className={styles.signOn} d="M2 40H118" />
          <path className={styles.pen} d={stroke(seed)} pathLength={1} />
        </svg>
      )}
      {signing && (
        <button
          type="button"
          className={styles.sign}
          aria-label="Sign message"
          disabled={!onSign}
          onClick={onSign}
        >
          <span>Sign here</span>
          <Icon icon={SignatureIcon} size={18} />
        </button>
      )}
      <div className={styles.top}>{top}</div>
      <div className={styles.foot}>{foot}</div>
    </div>
  );
}

/** A wallet that is linked: its name, its address, and as much ink as was read of it. */
export function LinkedCard({
  wallet,
  top = <span className={styles.name}>{wallet.name}</span>,
  inked = wallet.sync?.progress_pct ?? 0,
  ...card
}: { wallet: Wallet } & Pick<
  ComponentProps<typeof WalletCard>,
  "formed" | "waiting" | "top" | "inked"
>) {
  const address = shortAddress(wallet.address);
  return (
    <WalletCard
      seed={address}
      inked={inked}
      top={top}
      foot={<span data-sensitive="">{address}</span>}
      {...card}
    />
  );
}

/** A card's place in a skeleton. */
export function SampleCard({ children }: { children?: ReactNode }) {
  return (
    <div className={styles.sample}>
      <div skullet-block="" className={styles.sampleFace} />
      {children}
    </div>
  );
}

/** A card too small to read, to tell wallets apart by. */
export function MiniCard({ seed, small = false }: { seed: string; small?: boolean }) {
  return (
    <span
      className={styles.mini}
      data-small={small || undefined}
      style={inkStyle(seed, 100)}
      aria-hidden="true"
      data-sensitive=""
    >
      <svg viewBox="110 70 80 55" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <path className={styles.ink} d={drawn(shapeOf(seed, 1))} />
      </svg>
    </span>
  );
}

/** Several cards, one over the other. */
export function MiniDeck({ seeds }: { seeds: readonly string[] }) {
  return (
    <span className={styles.miniDeck} aria-hidden="true">
      {seeds.slice(0, 3).map((seed, index) => (
        <MiniCard key={`${index}:${seed}`} seed={seed} />
      ))}
    </span>
  );
}

/** Seeds whose inks differ. */
const FAN = ["tide", "bay", "reef"];

/** Three cards held like a hand, before there is any. */
export function CardFan() {
  return (
    <div className={styles.fan} aria-hidden="true">
      {FAN.map((seed) => (
        <div key={seed} className={styles.fanned}>
          <WalletCard seed={seed} inked={100} />
        </div>
      ))}
    </div>
  );
}
