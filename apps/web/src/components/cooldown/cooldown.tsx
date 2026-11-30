"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { waitText } from "@/lib/time";
import styles from "./cooldown.module.css";
import type { Cooldown } from "./use-cooldown";

/** "Try again in 8 seconds", counting down. Assistive technology hears the wait once, not every
 *  second, then that it is over. */
export function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  const [announced] = useState(() => waitText(until - Date.now()));
  const left = until - now;
  useEffect(() => {
    if (left <= 0) return;
    // On the second, so a number never shows twice as long as the next.
    const timer = window.setTimeout(() => setNow(Date.now()), left % 1_000 || 1_000);
    return () => window.clearTimeout(timer);
  }, [left]);
  if (left <= 0) return <span>You can try again now.</span>;
  return (
    <>
      <span aria-hidden className={styles.time}>
        Try again in {waitText(left)}.
      </span>
      <span className={styles.srOnly}>Try again in {announced}.</span>
    </>
  );
}

/** A limit's own words and its countdown, for where a failure's message shows. */
export function CooldownText({ cooldown }: { cooldown: Cooldown }) {
  return (
    <>
      {cooldown.message} <Countdown key={cooldown.until} until={cooldown.until} />
    </>
  );
}

/**
 * Says which limit an action met and counts down to its end, when it leaves by itself. It stays
 * mounted, so that end is announced too.
 */
export function CooldownNotice({ cooldown, ended }: { cooldown: Cooldown | null; ended: boolean }) {
  return (
    <>
      {cooldown && (
        <Alert tone="warning" title={cooldown.message} data-cooldown="">
          <Countdown key={cooldown.until} until={cooldown.until} />
        </Alert>
      )}
      <span role="status" className={styles.srOnly}>
        {ended && !cooldown ? "You can try again now." : ""}
      </span>
    </>
  );
}
