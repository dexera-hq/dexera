import type { FollowEnd } from "./follow";
import { leaveIfSignedOut } from "./login";
import { reconnectDelay, sleep, withJitter } from "./sleep";
import { isRefused, retryAfter } from "./web-client";

export type Checks = {
  /** One check; a throw counts as a failed one. */
  check: (signal: AbortSignal) => Promise<void>;
  /** How long to wait after a check that worked, in milliseconds, while the tab is shown. */
  visibleMs: number;
  /** The same while the tab is hidden. */
  hiddenMs: number;
  /** A check worked. */
  passed: () => void;
  /** A check failed, and the next comes after a backoff. A refusal (a 4xx) ends checking. */
  failed: (error: unknown) => void;
  signal: AbortSignal;
};

/**
 * Checks at once, then again every `visibleMs` while the tab is shown and every `hiddenMs` while
 * it is hidden, until `signal` aborts. A tab shown again, or focused, checks at once. A failed
 * check waits with a jittered backoff instead, so a server that keeps failing is never asked in a
 * tight loop.
 */
export async function followChecks({
  check,
  visibleMs,
  hiddenMs,
  passed,
  failed,
  signal,
}: Checks): Promise<FollowEnd> {
  let wake: AbortController | null = null;
  // Asked for while a check runs, the next one follows it at once: it may have read too early.
  let asked = false;
  const attend = () => {
    if (document.visibilityState !== "visible") return;
    asked = true;
    wake?.abort();
  };
  document.addEventListener("visibilitychange", attend);
  window.addEventListener("focus", attend);
  let failures = 0;
  try {
    while (!signal.aborted) {
      asked = false;
      let error: unknown = null;
      try {
        await check(signal);
        failures = 0;
        passed();
      } catch (thrown) {
        if (signal.aborted) break;
        if (leaveIfSignedOut(thrown)) return { kind: "signed_out" };
        if (isRefused(thrown)) return { kind: "refused", error: thrown };
        failures += 1;
        error = thrown;
        failed(thrown);
      }
      if (asked) continue;
      const shown = document.visibilityState === "visible";
      const wait =
        failures > 0
          ? reconnectDelay(failures, retryAfter(error))
          : withJitter(shown ? visibleMs : hiddenMs);
      wake = new AbortController();
      await sleep(wait, AbortSignal.any([signal, wake.signal]));
      wake = null;
    }
    return { kind: "aborted" };
  } finally {
    document.removeEventListener("visibilitychange", attend);
    window.removeEventListener("focus", attend);
  }
}
