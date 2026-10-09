// Adapted from AI Elements (https://elements.ai-sdk.dev), Copyright Vercel, Inc. Apache-2.0.
"use client";

import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { AnimatePresence, motion, type Transition, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import styles from "./collapse.module.css";

export function cx(...names: (string | false | null | undefined)[]) {
  return names.filter(Boolean).join(" ");
}

/** A decorative Hugeicons glyph; the control around it carries the name. */
export function Glyph({
  icon,
  size = 16,
  className,
}: {
  icon: IconSvgElement;
  size?: number;
  className?: string;
}) {
  return (
    <HugeiconsIcon
      icon={icon}
      size={size}
      strokeWidth={1.5}
      className={className}
      aria-hidden="true"
      focusable="false"
    />
  );
}

/** Panel motion: height on Arc's critically damped spring with a short fade. Reduced motion swaps instantly. */
function transitionFor(reduced: boolean): Transition {
  if (reduced) return { duration: 0 };
  return {
    height: motionTokens.spring.smooth,
    opacity: { duration: motionTokens.duration.fast, ease: [...motionTokens.ease.standard] },
  };
}

function Panel({ id, instant, children }: { id: string; instant: boolean; children: ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  // The panel clips only while its height moves, so keyboard focus rings inside are never cut off at rest.
  const [settled, setSettled] = useState(instant);
  return (
    <motion.div
      id={id}
      className={styles.panel}
      data-settled={settled ? "" : undefined}
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={transitionFor(reduced)}
      onAnimationStart={() => setSettled(false)}
      onAnimationComplete={() => setSettled(true)}
    >
      {children}
    </motion.div>
  );
}

/**
 * The content half of a disclosure, in place of Radix Collapsible. Closed content is unmounted, so it is
 * out of the tab order and the accessibility tree; the trigger points `aria-controls` at `id` while open.
 */
export function CollapsePanel({
  open,
  id,
  children,
}: {
  open: boolean;
  id: string;
  children: ReactNode;
}) {
  // Content that is open on the first render appears in place; later openings animate.
  const first = useRef(true);
  useEffect(() => {
    first.current = false;
  }, []);
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <Panel key="panel" id={id} instant={first.current}>
          {children}
        </Panel>
      ) : null}
    </AnimatePresence>
  );
}
