// Dexera addition to the bloub port: keeps the avatar from flickering between states.
"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Holds each value for at least `minMs` before showing another. A request during the hold is
 * remembered, and only the latest one is shown when the hold ends; a request for the value
 * already shown cancels any pending one. Pure: time comes in as an argument.
 */
export class DwellGate<T> {
  private shownValue: T;
  private since: number;
  private pending: { value: T } | null = null;

  constructor(
    private readonly minMs: number,
    initial: T,
    now: number,
  ) {
    this.shownValue = initial;
    this.since = now;
  }

  get shown(): T {
    return this.shownValue;
  }

  /** Asks for `next`; returns what to show now. */
  request(next: T, now: number): T {
    if (Object.is(next, this.shownValue)) {
      this.pending = null;
    } else if (now - this.since >= this.minMs) {
      this.show(next, now);
    } else {
      this.pending = { value: next };
    }
    return this.shownValue;
  }

  /** Milliseconds until a pending value may show, or `null` with nothing pending. */
  wait(now: number): number | null {
    if (!this.pending) return null;
    return Math.max(0, this.minMs - (now - this.since));
  }

  /** Shows the pending value if the hold is over; returns what to show now. */
  flush(now: number): T {
    if (this.pending && now - this.since >= this.minMs) this.show(this.pending.value, now);
    return this.shownValue;
  }

  private show(value: T, now: number) {
    this.shownValue = value;
    this.since = now;
    this.pending = null;
  }
}

/** `value`, held for at least `minMs` each time it changes (see `DwellGate`). */
export function useDwell<T>(value: T, minMs: number): T {
  const gate = useRef<DwellGate<T> | null>(null);
  gate.current ??= new DwellGate(minMs, value, performance.now());
  const [shown, setShown] = useState(value);

  useEffect(() => {
    const current = gate.current;
    if (!current) return;
    setShown(current.request(value, performance.now()));
    let timer = 0;
    // A timeout can fire a little before `performance.now()` reaches the deadline, so this
    // keeps waiting until the pending value has shown rather than trusting a single timeout.
    const schedule = () => {
      const wait = current.wait(performance.now());
      if (wait === null) return;
      timer = window.setTimeout(() => {
        setShown(current.flush(performance.now()));
        schedule();
      }, wait);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [value]);

  return shown;
}
