// Ported from Rare UI (https://rareui.com), github.com/swamimalode07/rare-ui.
// Copyright (c) 2026 Swami Malode. MIT + Commons Clause License Condition v1.0 + Attribution.
"use client";

import {
  AnimatePresence,
  animate,
  motion,
  type Transition,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import styles from "./delete-button.module.css";

const HINGE = "3px 6px";
const LID_OPEN = -35;
const WALL_TOP = 6;
const WALL_TOP_OPEN = 13.5;
const WALL_BASE = 20;

// Dexera: three sizes instead of upstream's single 48px tile, so it fits a toolbar or a list row.
// The panel holds the two circles, the gap between them and an inset on each side.
const SIZES = {
  sm: { tile: 32, circle: 24, gap: 4, inset: 4, glyph: 16, mark: 12 },
  md: { tile: 38, circle: 26, gap: 6, inset: 8, glyph: 18, mark: 13 },
  lg: { tile: 48, circle: 28, gap: 8, inset: 10, glyph: 20, mark: 14 },
} as const;
const HOLD = { deleted: 1400, kept: 600 };

const EASE = [0.32, 0.72, 0, 1] as const;
const EASE_LID = [0.34, 1.1, 0.64, 1] as const;

const WIDTH = { duration: 0.62, ease: EASE } as const;
const LID = { duration: 0.6, ease: EASE_LID } as const;
const WALL = { duration: 0.56, ease: EASE } as const;
const IN = { duration: 0.44, ease: EASE, delay: 0.14 } as const;
const OUT = { duration: 0.3, ease: EASE } as const;
const TAP = { duration: 0.2, ease: EASE } as const;
const SWAP = { duration: 0.22, ease: EASE } as const;
const SETTLE = { duration: 0.45, ease: EASE } as const;
const PRESS = {
  type: "spring",
  stiffness: 520,
  damping: 18,
  mass: 0.5,
} as const;
const INSTANT = { duration: 0 } as const;

const CHECK = "M4 12.5 9.5 18 20 7";

const ICON = {
  viewBox: "0 0 24 24",
  fill: "none",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const panelMotion = {
  hidden: { opacity: 0, x: -6, transition: OUT },
  shown: { opacity: 1, x: 0, transition: { ...IN, staggerChildren: 0.07 } },
};

const circleMotion = {
  hidden: { opacity: 0, scale: 0.9, transition: OUT },
  shown: { opacity: 1, scale: 1, transition: IN },
};

function Circle({
  label,
  size,
  onClick,
  children,
}: {
  label: string;
  size: number;
  onClick: () => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion() ?? false;

  return (
    <motion.div className={styles.circleWrap} variants={reduced ? undefined : circleMotion}>
      <motion.button
        type="button"
        aria-label={label}
        onClick={onClick}
        whileHover={reduced ? undefined : { scale: 1.03 }}
        whileTap={reduced ? undefined : { scale: 0.84 }}
        transition={PRESS}
        className={styles.circle}
      >
        <svg {...ICON} width={size} height={size} stroke="currentColor" strokeWidth="3.5">
          {children}
        </svg>
      </motion.button>
    </motion.div>
  );
}

type Status = "idle" | "deleted" | "kept";

export type DeleteButtonProps = Omit<
  ComponentProps<"div">,
  "ref" | "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd"
> & {
  onConfirm?: () => void;
  onCancel?: () => void;
  /** Dexera: names the trigger, such as “Delete Floor”. */
  label?: string;
  /** Dexera: names the confirming button, saying what deleting does. */
  confirmLabel?: string;
  /** Dexera: `sm` for a list row, `md` beside a small floating toolbar, `lg` is upstream's tile. */
  size?: keyof typeof SIZES;
  /** Dexera: `tile` is upstream's muted tile, `floating` a raised one for overlays, `ghost` shows only the bin until opened. */
  variant?: "tile" | "floating" | "ghost";
};

export function DeleteButton({
  className,
  onConfirm,
  onCancel,
  label = "Delete",
  confirmLabel = "Confirm delete",
  size = "lg",
  variant = "tile",
  style,
  ...props
}: DeleteButtonProps) {
  const reduced = useReducedMotion() ?? false;
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const timing = (transition: Transition) => (reduced ? INSTANT : transition);
  const metrics = SIZES[size];
  const panel = metrics.circle * 2 + metrics.gap + metrics.inset * 2;

  const top = useMotionValue(WALL_TOP);
  const wall = useTransform(top, (y) => WALL_BASE - y);
  const bin = useMotionTemplate`M19 ${top}v${wall}a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V${top}`;
  const settle = useMotionValue(1);

  useEffect(() => {
    const walls = animate(top, open ? WALL_TOP_OPEN : WALL_TOP, reduced ? INSTANT : WALL);
    return () => walls.stop();
  }, [open, reduced, top]);

  useEffect(() => {
    if (status === "idle") return;
    const nudge = status === "kept" && !reduced ? animate(settle, [1, 0.86, 1], SETTLE) : null;
    const done = setTimeout(() => setStatus("idle"), HOLD[status]);
    return () => {
      nudge?.stop();
      clearTimeout(done);
    };
  }, [status, reduced, settle]);

  const resolve = (next: Exclude<Status, "idle">) => {
    setOpen(false);
    setStatus(next);
    trigger.current?.focus();
    (next === "deleted" ? onConfirm : onCancel)?.();
  };

  // Dexera: Escape with focus inside closes only the confirmation. It is caught on the window
  // before anything else, since a dialog or popover around the button listens on the document.
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || !root.current?.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    resolve("kept");
  });
  useEffect(() => {
    if (!open) return;
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [open]);

  return (
    <motion.div
      data-slot="delete-button"
      data-state={open ? "open" : "closed"}
      data-status={status}
      data-size={size}
      data-variant={variant}
      className={[styles.root, className].filter(Boolean).join(" ")}
      style={
        {
          "--delete-tile": `${metrics.tile}px`,
          "--delete-circle": `${metrics.circle}px`,
          "--delete-gap": `${metrics.gap}px`,
          ...style,
        } as CSSProperties
      }
      animate={{ width: open ? metrics.tile + panel : metrics.tile }}
      transition={timing(WIDTH)}
      {...props}
      ref={root}
    >
      <motion.button
        ref={trigger}
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => {
          if (open) return resolve("kept");
          setStatus("idle");
          setOpen(true);
          // Dexera: Safari leaves a clicked button unfocused; focus inside lets Escape close it.
          trigger.current?.focus();
        }}
        whileTap={reduced ? undefined : { scale: 0.94 }}
        transition={TAP}
        className={styles.trigger}
      >
        <AnimatePresence mode="wait" initial={false}>
          {status === "deleted" ? (
            <motion.svg
              key="done"
              {...ICON}
              width={metrics.glyph}
              height={metrics.glyph}
              className={styles.done}
              stroke="currentColor"
              strokeWidth="2.5"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={timing(SWAP)}
            >
              <motion.path
                d={CHECK}
                initial={reduced ? undefined : { pathLength: 0 }}
                animate={reduced ? undefined : { pathLength: 1 }}
                transition={SETTLE}
              />
            </motion.svg>
          ) : (
            <motion.svg
              key="bin"
              {...ICON}
              width={metrics.glyph}
              height={metrics.glyph}
              stroke="currentColor"
              strokeWidth="2"
              className={styles.bin}
              style={{ scale: settle }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={timing(SWAP)}
            >
              <motion.path d={bin} />
              <motion.g
                style={{ transformBox: "view-box", transformOrigin: HINGE }}
                animate={{ rotate: open ? LID_OPEN : 0 }}
                transition={timing(LID)}
              >
                <path d="M3 6h18" />
                <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </motion.g>
            </motion.svg>
          )}
        </AnimatePresence>
      </motion.button>

      <span role="status" aria-live="polite" className={styles.srOnly}>
        {status === "deleted" ? "Deleted" : status === "kept" ? "Kept" : ""}
      </span>

      <AnimatePresence>
        {open && (
          <motion.div
            key="panel"
            style={{ width: panel }}
            className={styles.panel}
            variants={reduced ? undefined : panelMotion}
            initial="hidden"
            animate="shown"
            exit="hidden"
          >
            <span aria-hidden className={styles.notch} />
            <Circle label={confirmLabel} size={metrics.mark} onClick={() => resolve("deleted")}>
              <path d={CHECK} className={styles.confirmMark} />
            </Circle>
            <Circle label="Cancel" size={metrics.mark} onClick={() => resolve("kept")}>
              <path d="M6 6 18 18M18 6 6 18" />
            </Circle>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export default DeleteButton;
