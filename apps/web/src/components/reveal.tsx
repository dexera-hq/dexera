import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useState } from "react";

import { EASE_OUT } from "@/lib/ease";

type RevealProps = {
  children: ReactNode;
  className?: string | undefined;
  delay?: number;
};

type RevealSectionProps = RevealProps & { id?: string | undefined };

function useCanAnimate() {
  const [hydrated, setHydrated] = useState(false);
  const reduceMotion = useReducedMotion();
  useEffect(() => setHydrated(true), []);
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
