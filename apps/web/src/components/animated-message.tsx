import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function AnimatedMessage({
  children,
  id,
  role,
  className,
}: {
  children?: ReactNode;
  id?: string | undefined;
  role: "alert" | "status";
  className?: string | undefined;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {children ? (
        <motion.p
          key="message"
          id={id}
          role={role}
          aria-live="polite"
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
          className={cn("text-sm text-muted-foreground", className)}
        >
          {children}
        </motion.p>
      ) : null}
    </AnimatePresence>
  );
}
