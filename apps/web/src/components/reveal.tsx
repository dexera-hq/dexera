import { motion } from "motion/react";
import { type ReactNode, useSyncExternalStore } from "react";

import { EASE_OUT } from "@/lib/ease";

import { useMotionPreference } from "./motion-provider";

type RevealProps = {
  children: ReactNode;
  className?: string | undefined;
  delay?: number;
};

type RevealSectionProps = RevealProps & { id?: string | undefined };

const subscribeToHydration = () => () => undefined;

function useCanAnimate() {
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  const reduceMotion = useMotionPreference();
  return hydrated && !reduceMotion;
}

export function Reveal({ children, delay = 0, ...props }: RevealProps) {
  const canAnimate = useCanAnimate();
  if (!canAnimate) return <div {...props}>{children}</div>;
  return (
    <motion.div
      {...props}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.7, delay, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}

export function RevealSection({ children, delay = 0, ...props }: RevealSectionProps) {
  const canAnimate = useCanAnimate();
  if (!canAnimate) return <section {...props}>{children}</section>;
  return (
    <motion.section
      {...props}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.75, delay, ease: EASE_OUT }}
    >
      {children}
    </motion.section>
  );
}
