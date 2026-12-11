"use client";

import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";

/** The attribute naming each element that glides; its value tells it from its siblings. */
export const FLIP_KEY = "data-flip";

/** The attribute on an element a pointer is shaping: it holds still, as the pointer moves it, not
 *  the glide. */
export const HELD = "data-resizing";

const ANIMATION_ID = "flip";
const EASE = `cubic-bezier(${motionTokens.ease.standard.join(", ")})`;
const DURATION_MS = motionTokens.duration.standard * 1000 + 40;

function measure(root: HTMLElement) {
  const rects = new Map<string, DOMRect>();
  for (const element of root.querySelectorAll<HTMLElement>(`[${FLIP_KEY}]`)) {
    rects.set(element.getAttribute(FLIP_KEY) ?? "", element.getBoundingClientRect());
  }
  return rects;
}

/**
 * Glides the marked elements in `container` from where they were to where a layout change puts
 * them, growing or shrinking those whose size changed. Call the returned `capture` just before the
 * change: it reads where each element is now, mid glide included, so a quick run of changes flows
 * from one to the next. Off when `disabled`, for reduced motion.
 */
export function useFlip(container: RefObject<HTMLElement | null>, disabled: boolean) {
  const pending = useRef<Map<string, DOMRect> | null>(null);

  const play = useCallback(() => {
    const before = pending.current;
    const root = container.current;
    pending.current = null;
    if (!before || !root) return;
    for (const element of root.querySelectorAll<HTMLElement>(`[${FLIP_KEY}]`)) {
      if (element.hasAttribute(HELD)) continue;
      for (const running of element.getAnimations()) {
        if (running.id === ANIMATION_ID) running.cancel();
      }
      const was = before.get(element.getAttribute(FLIP_KEY) ?? "");
      if (!was) continue;
      const now = element.getBoundingClientRect();
      const dx = was.left - now.left;
      const dy = was.top - now.top;
      const resized =
        Math.abs(was.width - now.width) > 0.5 || Math.abs(was.height - now.height) > 0.5;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && !resized) continue;
      const from: Keyframe = { transform: `translate(${dx}px, ${dy}px)` };
      const to: Keyframe = { transform: "translate(0, 0)" };
      if (resized) {
        Object.assign(from, { width: `${was.width}px`, height: `${was.height}px` });
        Object.assign(to, { width: `${now.width}px`, height: `${now.height}px` });
      }
      const animation = element.animate([from, to], { duration: DURATION_MS, easing: EASE });
      animation.id = ANIMATION_ID;
    }
  }, [container]);

  // The change has reached the page but not the screen: glide from the captured places.
  useLayoutEffect(play);

  return useCallback(() => {
    const root = container.current;
    if (disabled || !root) return;
    const rects = measure(root);
    pending.current = rects;
    // A change that rendered nothing, such as a pointer letting go of a card it shaped directly,
    // still glides, on the next frame.
    requestAnimationFrame(() => {
      if (pending.current === rects) play();
    });
  }, [container, disabled, play]);
}
