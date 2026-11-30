const MAX_RECONNECT_MS = 30_000;

/**
 * How long a live stream waits before reconnecting after `failures` failures in a row: `quick`
 * after one that ended normally (none), then a second doubling up to 30 seconds, each within 20%
 * either way so many clients do not reconnect at once.
 */
export function reconnectDelay(failures: number, quick = 250): number {
  const wait = failures === 0 ? quick : Math.min(MAX_RECONNECT_MS, 1000 * 2 ** (failures - 1));
  return wait * (0.8 + Math.random() * 0.4);
}

/** A stream that lasted this long ended because its time was up. */
const LASTED_MS = 5_000;

/**
 * Whether the stream opened at `openedAt` ended as planned or was cut while it worked, after `failures` failures in a row, so
 * the next opens at once and nothing is shown as lost. Streams end every minute or so, inside
 * Cloudflare's limits, and no timer may come between two: a hidden tab's run as rarely as once a
 * minute, and its alerts are evaluated only while a stream is open. A short stream waits instead,
 * so a server that keeps ending them is never asked in a tight loop.
 */
export function endedOnTime(failures: number, openedAt: number, now = Date.now()): boolean {
  return failures === 0 && now - openedAt >= LASTED_MS;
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
