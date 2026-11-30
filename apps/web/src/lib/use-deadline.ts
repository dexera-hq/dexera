"use client";

import { useEffect, useRef } from "react";

/** The longest a browser timer waits; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** Runs `onEnd` at `until` (epoch milliseconds) however far away it is, never before. */
export function useDeadline(until: number | null | undefined, onEnd: () => void) {
  const end = useRef(onEnd);
  useEffect(() => {
    end.current = onEnd;
  });
  useEffect(() => {
    if (until == null) return;
    let timer = 0;
    const wait = () => {
      const left = Math.max(0, until - Date.now());
      timer = window.setTimeout(
        () => (Date.now() < until ? wait() : end.current()),
        Math.min(left, MAX_TIMER_MS),
      );
    };
    wait();
    return () => window.clearTimeout(timer);
  }, [until]);
}
