import type { Variants } from "motion/react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";

export type StepCustom = { direction: number; reduce: boolean };

/** Steps rise into place going forward; going back, they settle down from above. */
export const stepMotion: Variants = {
  enter: ({ direction, reduce }: StepCustom) =>
    reduce ? { opacity: 0 } : { opacity: 0, y: direction * 12 },
  center: ({ reduce }: StepCustom) => ({
    opacity: 1,
    y: 0,
    transition: reduce
      ? { duration: motionTokens.duration.instant }
      : {
          y: motionTokens.spring.smooth,
          opacity: {
            duration: motionTokens.duration.standard,
            ease: motionTokens.ease.enter,
            delay: 0.06,
          },
        },
  }),
  exit: ({ direction, reduce }: StepCustom) =>
    reduce
      ? { opacity: 0, transition: { duration: 0 } }
      : {
          opacity: 0,
          y: direction * -8,
          transition: {
            duration: motionTokens.duration.exit,
            ease: motionTokens.ease.standard,
          },
        },
};
