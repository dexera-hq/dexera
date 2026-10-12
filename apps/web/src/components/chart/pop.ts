import { useReducedMotion } from "motion/react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";

/**
 * How the chart's floating controls come and go, as props for a `motion` element inside
 * `AnimatePresence`: they pop in and out, or only fade under reduced motion.
 */
export function usePop() {
  const reduced = useReducedMotion();
  const transition = motionTokens.spring.snappy;
  if (reduced) {
    return { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition };
  }
  return {
    initial: { opacity: 0, scale: 0.9, filter: `blur(${motionTokens.blur.subtle}px)` },
    animate: { opacity: 1, scale: 1, filter: "blur(0px)" },
    exit: { opacity: 0, scale: 0.9, transition: { duration: motionTokens.duration.exit } },
    transition,
  };
}
