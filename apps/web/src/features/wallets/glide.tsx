"use client";

import { animate, useReducedMotion } from "motion/react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";

/** As tall as its content, and when that changes it gets there in one movement. */
export function Glide({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const frame = outer.current;
    const content = inner.current;
    if (!frame || !content || reduced) return;
    let height = content.offsetHeight;
    let moving: ReturnType<typeof animate> | null = null;
    const rest = () => {
      moving = null;
      // Free again, so a card that lifts or tilts is not cut off.
      frame.style.height = "";
      frame.style.overflow = "";
    };
    const observer = new ResizeObserver(() => {
      const next = content.offsetHeight;
      if (next === height) return;
      const from = moving ? frame.offsetHeight : height;
      moving?.stop();
      height = next;
      frame.style.height = `${from}px`;
      frame.style.overflow = "clip";
      moving = animate(from, next, {
        ...motionTokens.spring.smooth,
        onUpdate: (value) => {
          frame.style.height = `${value}px`;
        },
        onComplete: rest,
      });
    });
    observer.observe(content);
    return () => {
      observer.disconnect();
      moving?.stop();
      rest();
    };
  }, [reduced]);
  return (
    <div ref={outer}>
      <div ref={inner}>{children}</div>
    </div>
  );
}
