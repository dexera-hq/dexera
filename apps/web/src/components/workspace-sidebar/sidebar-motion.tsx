import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

import { useSidebar } from "@/components/ui/sidebar";

export const SIDEBAR_EASE = [0.32, 0.72, 0, 1] as const;

export function sidebarTransition(reduceMotion: boolean | null, duration = 0.2) {
  return { duration: reduceMotion ? 0 : duration, ease: SIDEBAR_EASE };
}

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
          initial={reduceMotion ? false : { opacity: 0, x: -6 }}
          animate={{
            opacity: 1,
            x: 0,
            transition: {
              ...sidebarTransition(reduceMotion, 0.16),
              delay: reduceMotion ? 0 : 0.07,
            },
          }}
          exit={{
            opacity: 0,
            x: -6,
            transition: sidebarTransition(reduceMotion, 0.1),
          }}
        >
          {children}
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}
