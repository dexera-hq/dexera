/** The API counts a use a little after the page does, so the page waits that much longer. */
const SLACK_MS = 500;

/**
 * A limit the API counts exactly, counted here too, so a page can say when it ends before a request
 * meets it. The API's answer is what holds.
 */
export class SlidingLimit {
  private times: number[] = [];

  constructor(private readonly rule: { readonly max: number; readonly seconds: number }) {}

  private get window() {
    return this.rule.seconds * 1_000 + SLACK_MS;
  }

  /** Counts one use, and returns it for `release`. */
  take(now: number): number {
    this.times = this.recent(now);
    this.times.push(now);
    return now;
  }

  /** Forgets a use that came to nothing. */
  release(taken: number) {
    const index = this.times.indexOf(taken);
    if (index >= 0) this.times.splice(index, 1);
  }

  /** When there is room for another, or null when there is now. */
  fullUntil(now: number): number | null {
    const recent = this.recent(now);
    const oldest = recent.at(-this.rule.max);
    return oldest === undefined ? null : oldest + this.window;
  }

  private recent(now: number) {
    // A clock moved back leaves no use in the future to wait for.
    return this.times.filter((at) => at <= now && now - at < this.window);
  }
}
