"use client";

import { useCallback, useEffect, useState } from "react";
import { isRateLimited, retryAfter } from "@/lib/web-client";

/** A limit someone reached: what to tell them, and when it ends. */
export type Cooldown = { message: string; until: number };

/** The limit a request met, or null when it failed for another reason. */
export function cooldownOf(error: unknown): Cooldown | null {
  return isRateLimited(error)
    ? { message: error.message, until: Date.now() + retryAfter(error) }
    : null;
}

/** The longest a browser timer waits. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** The cooldown an action is in, which ends by itself. `ended` is true from then until the next. */
export function useCooldown() {
  const [cooldown, setCooldown] = useState<Cooldown | null>(null);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    if (!cooldown) return;
    const wait = Math.max(0, cooldown.until - Date.now());
    const timer = window.setTimeout(
      () => {
        setCooldown(null);
        setEnded(true);
      },
      Math.min(wait, MAX_TIMER_MS),
    );
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const hold = useCallback((next: Cooldown) => {
    setEnded(false);
    setCooldown(next);
  }, []);
  /** Starts the cooldown `error` asks for; false when it asks for none. */
  const holdFor = useCallback(
    (error: unknown) => {
      const next = cooldownOf(error);
      if (next) hold(next);
      return next !== null;
    },
    [hold],
  );
  return { cooldown, ended, hold, holdFor };
}
