"use client";

import { createContext, type RefObject, useContext, useEffect, useState } from "react";
import { ARRIVAL_LIMIT_MS, CONTINUE_MS, HOLD_MS } from "./policy";

/** When the skeleton of the `Loading` around this gave way to its content, if one was visible. */
export const SkeletonLeft = createContext<RefObject<number> | null>(null);

/** One observer for every picture, so a list of hundreds costs no more than the rows that move. */
function createWatch(options: IntersectionObserverInit & { scrollMargin?: string }) {
  const listeners = new WeakMap<Element, (inside: boolean) => void>();
  let observer: IntersectionObserver | undefined;
  return (element: Element, listener: (inside: boolean) => void) => {
    observer ??= new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) listeners.get(target)?.(isIntersecting);
    }, options);
    const shared = observer;
    listeners.set(element, listener);
    shared.observe(element);
    return () => {
      listeners.delete(element);
      shared.unobserve(element);
    };
  };
}

/** About as far ahead as Chromium loads lazy images, in the page and in a list that scrolls by itself. */
const AHEAD = "2500px";
const watchNear = createWatch({ rootMargin: AHEAD, scrollMargin: AHEAD });
const watchInView = createWatch({});

/**
 * A picture's wait: whether to ask for it yet (`asked`), and whether it has kept someone waiting
 * long enough for a `LoadingShape` (`late`, with `continued` when that follows on from a skeleton).
 * Out of view it is neither, so nothing animates where nobody looks. `onGiveUp` runs if it has
 * still not come; pass the same function every time.
 */
export function useArrival(
  ref: RefObject<HTMLElement | null>,
  waiting: boolean,
  askedAlready: boolean,
  onGiveUp: () => void,
) {
  const skeletonLeft = useContext(SkeletonLeft);
  const [asked, setAsked] = useState(askedAlready);
  const [late, setLate] = useState<"late" | "continued" | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || !waiting) return;
    // Decided now, as the first look may be frames away, and only for that look.
    let follows = skeletonLeft !== null && performance.now() - skeletonLeft.current < CONTINUE_MS;
    let hold: number | undefined;
    let limit: number | undefined;
    const unwatchNear = watchNear(element, (near) => {
      if (!near) return;
      setAsked(true);
      limit ??= window.setTimeout(onGiveUp, ARRIVAL_LIMIT_MS);
    });
    // Waited for only while looked at: a row that a fast scroll passes gets no skeleton.
    const unwatchInView = watchInView(element, (inView) => {
      window.clearTimeout(hold);
      if (!inView) {
        setLate(null);
      } else if (follows) {
        setLate("continued");
      } else {
        hold = window.setTimeout(() => setLate("late"), HOLD_MS);
      }
      follows = false;
    });
    return () => {
      unwatchNear();
      unwatchInView();
      window.clearTimeout(hold);
      window.clearTimeout(limit);
    };
  }, [ref, waiting, onGiveUp, skeletonLeft]);
  return { asked, late };
}
