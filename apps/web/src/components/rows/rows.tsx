"use client";

import { AnimatePresence, motion, type Transition, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import styles from "./rows.module.css";

/** The most rows that wait their turn to rise in, so a long list never takes long to appear. */
const STAGGERED = 8;

/**
 * A tool panel's list. Rows there when it opens rise in one after another; rows that arrive or
 * leave later open or close their space, so the rows around them slide instead of jumping. Give
 * it a new `key` to show another list, whose rows then rise in.
 */
export function Rows<T>({
  label,
  items,
  idOf,
  children,
}: {
  label: string;
  items: readonly T[];
  idOf: (item: T) => string | number;
  /** Draws a `RowItem`, keyed by the item's id, with its place when the list opened. */
  children: (item: T, opening: number | null) => ReactNode;
}) {
  const opening = useRef<Map<string | number, number> | null>(null);
  opening.current ??= new Map(items.map((item, index) => [idOf(item), index]));
  useEffect(() => {
    opening.current = new Map();
  }, []);
  return (
    <ul className={styles.rows} aria-label={label}>
      <AnimatePresence>
        {items.map((item) => children(item, opening.current?.get(idOf(item)) ?? null))}
      </AnimatePresence>
    </ul>
  );
}

/** One item of `Rows`. It clips while its height opens or closes; the row inside keeps its padding. */
export function RowItem({
  opening,
  onArrived,
  children,
}: {
  /** Its place when the list opened, or null if it arrived later. */
  opening: number | null;
  /** Runs once the row has its space. */
  onArrived?: (item: HTMLLIElement) => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const item = useRef<HTMLLIElement>(null);
  const delay =
    opening === null || reduced ? 0 : Math.min(opening, STAGGERED) * motionTokens.stagger.item;
  const fade: Transition = {
    duration: motionTokens.duration.standard,
    ease: [...motionTokens.ease.enter],
    delay,
  };
  return (
    <motion.li
      ref={item}
      className={styles.item}
      initial={
        reduced
          ? { opacity: 0 }
          : opening === null
            ? { opacity: 0, height: 0 }
            : { opacity: 0, y: 8 }
      }
      animate={{ opacity: 1, y: 0, height: "auto" }}
      exit={
        reduced
          ? { opacity: 0, transition: { duration: motionTokens.duration.fast } }
          : {
              opacity: 0,
              height: 0,
              transition: {
                height: motionTokens.spring.smooth,
                opacity: {
                  duration: motionTokens.duration.fast,
                  ease: [...motionTokens.ease.standard],
                },
              },
            }
      }
      transition={{ height: motionTokens.spring.smooth, opacity: fade, y: fade }}
      onAnimationComplete={() => {
        if (item.current) onArrived?.(item.current);
      }}
    >
      {children}
    </motion.li>
  );
}
