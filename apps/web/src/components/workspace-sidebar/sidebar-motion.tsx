import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

import { useSidebar } from "@/components/ui/sidebar";

export function useSidebarExpanded() {
  const { isMobile, state } = useSidebar();
  return isMobile || state === "expanded";
}

export function AnimatedLabel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const expanded = useSidebarExpanded();

  return (
    <AnimatePresence initial={false}>
      {expanded ? (
        <motion.span
          className={className}
          initial={reduceMotion ? false : { opacity: 0, x: -4 }}
          animate={{ opacity: 1, x: 0 }}
          {...(reduceMotion ? {} : { exit: { opacity: 0, x: -4 } })}
          transition={{ duration: reduceMotion ? 0 : 0.14 }}
        >
          {children}
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}
