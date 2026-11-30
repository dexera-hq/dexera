const MAX_RECONNECT_MS = 30_000;

/** Up to a quarter more than `ms`, so pages refused together do not come back together. */
export const withJitter = (ms: number) => ms * (1 + Math.random() * 0.25);

/** How long a stream that ended normally waits, when it waits at all. */
const QUICK_MS = 250;

/**
 * How long a live stream waits before reconnecting after `failures` failures in a row: `QUICK_MS`
 * after one that ended normally (none), then a second doubling up to `most`, each within 20%
 * either way so many clients do not reconnect at once. Never sooner than `atLeast`, the wait a
 * limit asked for.
 */
export function reconnectDelay(failures: number, atLeast = 0, most = MAX_RECONNECT_MS): number {
  const wait = failures === 0 ? QUICK_MS : Math.min(most, 1000 * 2 ** (failures - 1));
  return Math.max(wait * (0.8 + Math.random() * 0.4), withJitter(atLeast));
}

/** Waits `ms`, or less when `signal` aborts first. Leaves no listener on `signal` either way, so
 *  a long-lived signal can pace many waits. */
export function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
