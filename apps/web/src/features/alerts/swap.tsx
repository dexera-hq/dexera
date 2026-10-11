"use client";

import { AnimatePresence, motion, type Transition } from "motion/react";
import type { ReactNode } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import styles from "./control-center.module.css";

const blurred = `blur(${motionTokens.blur.subtle}px)`;
const leave: Transition = {
  duration: motionTokens.duration.instant,
  ease: [...motionTokens.ease.exit],
};

/** An icon that swaps for another with a short blur and scale when `id` changes. */
export function Swap({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span className={styles.swap} aria-hidden="true">
      <AnimatePresence initial={false}>
        <motion.span
          key={id}
          className={styles.swapPhase}
          initial={{ opacity: 0, filter: blurred, scale: 0.7 }}
          animate={{ opacity: 1, filter: "blur(0px)", scale: 1 }}
          exit={{ opacity: 0, filter: blurred, scale: 0.7, transition: leave }}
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
  return (
    <span className={styles.roll}>
      <AnimatePresence initial={false}>
        <motion.span
          key={text}
          className={styles.rollPhase}
          initial={{ opacity: 0, filter: blurred, y: "0.6em" }}
          animate={{ opacity: 1, filter: "blur(0px)", y: 0 }}
          exit={{ opacity: 0, filter: blurred, y: "-0.6em", transition: leave }}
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
