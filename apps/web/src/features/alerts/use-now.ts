import { useEffect, useState } from "react";
import { MINUTE_MS } from "@/lib/time";

/**
 * The time, renewed every `everyMs`, for relative times such as "in 3 days". The default half
 * minute keeps minute-precise times at most that far behind.
 */
export function useNow(everyMs = MINUTE_MS / 2): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}
