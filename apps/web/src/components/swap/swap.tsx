"use client";

import { AnimatePresence, motion, type Transition, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import styles from "./swap.module.css";

const blurred = `blur(${motionTokens.blur.subtle}px)`;
const leave: Transition = {
  duration: motionTokens.duration.instant,
  ease: [...motionTokens.ease.exit],
};

/** Where a phase comes from or goes; with reduced motion it only fades. */
const useAway = (shift: { scale: number } | { y: string }) =>
  useReducedMotion() ? { opacity: 0 } : { opacity: 0, filter: blurred, ...shift };

/** An icon that swaps for another with a short blur and scale when `id` changes. */
export function Swap({ id, children }: { id: string; children: ReactNode }) {
  const away = useAway({ scale: 0.7 });
  return (
    <span className={styles.swap} aria-hidden="true">
      <AnimatePresence initial={false}>
        <motion.span
          key={id}
          className={styles.swapPhase}
          initial={away}
          animate={{ opacity: 1, filter: "blur(0px)", scale: 1 }}
          exit={{ ...away, transition: leave }}
          transition={motionTokens.spring.snappy}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Text that rolls up with a short blur when it changes. */
export function Roll({ text }: { text: string }) {
  const away = useAway({ y: "0.6em" });
  const gone = useAway({ y: "-0.6em" });
  return (
    <span className={styles.roll}>
      <AnimatePresence initial={false}>
        <motion.span
          key={text}
          className={styles.rollPhase}
          initial={away}
          animate={{ opacity: 1, filter: "blur(0px)", y: 0 }}
          exit={{ ...gone, transition: leave }}
          transition={{
            duration: motionTokens.duration.standard,
            ease: [...motionTokens.ease.enter],
          }}
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
