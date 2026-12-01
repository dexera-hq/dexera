"use client";

import { useEffect, useState } from "react";
import { DAY_MS, formatUntil, HOUR_MS, MINUTE_MS, pad } from "@/lib/time";
import styles from "./rooms.module.css";

/** "4:32", "2:04:32", "3d 2h". */
function left(ms: number) {
  if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)}d ${Math.floor((ms % DAY_MS) / HOUR_MS)}h`;
  const seconds = pad(Math.floor((ms % MINUTE_MS) / 1_000));
  const minutes = Math.floor((ms % HOUR_MS) / MINUTE_MS);
  return ms >= HOUR_MS
    ? `${Math.floor(ms / HOUR_MS)}:${pad(minutes)}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** Says someone is timed out, and counts down to its end. */
export function TimedOut({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className={styles.timedOut}>
      <span className={styles.timedOutLeft} aria-hidden>
        {left(Math.max(0, until - now))}
      </span>
      <span role="status">
        You're timed out here until {formatUntil(until)}. You can still read.
      </span>
    </div>
  );
}
