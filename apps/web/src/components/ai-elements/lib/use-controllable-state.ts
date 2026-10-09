// Adapted from AI Elements (https://elements.ai-sdk.dev), Copyright Vercel, Inc. Apache-2.0.
"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";

type Options<T> = {
  /** The controlled value. While it is defined the component follows it. */
  prop: T | undefined;
  /** The starting value when uncontrolled. */
  defaultProp: T;
  /** Called with every requested change, controlled or not. */
  onChange?: (value: T) => void;
};

/**
 * Controlled or uncontrolled state with a stable setter, in place of Radix's `useControllableState`.
 * The setter reads the latest value and callback from refs, so effects can depend on it without re-running.
 */
export function useControllableState<T>({ prop, defaultProp, onChange }: Options<T>) {
  const [inner, setInner] = useState(defaultProp);
  const controlled = prop !== undefined;
  const value = controlled ? prop : inner;
  const latest = useRef({ value, controlled, onChange });
  useLayoutEffect(() => {
    latest.current = { value, controlled, onChange };
  });
  const setValue = useCallback((next: T) => {
    const current = latest.current;
    if (Object.is(next, current.value)) return;
    if (!current.controlled) setInner(next);
    // Keep the ref current until the next commit, so two calls in one tick do not both fire.
    latest.current = { ...current, value: next };
    current.onChange?.(next);
  }, []);
  return [value, setValue] as const;
}
