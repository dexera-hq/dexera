import { useSyncExternalStore } from "react";

/**
 * When the dashboard trades its sidebar and side-by-side panes for one column. A stylesheet can
 * only repeat it, and `tests/panes.test.ts` holds each to it.
 */
export const PHONE_LAYOUT = "(max-width: 900px)";

/** The person asked their system for less motion. */
export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** Whether the media query matches right now, for code that runs on an event. */
export const matchesMedia = (query: string) => window.matchMedia(query).matches;

/** Calls `listener` as the query starts or stops matching; returns how to stop. */
export function watchMedia(query: string, listener: (matches: boolean) => void) {
  const media = window.matchMedia(query);
  const changed = () => listener(media.matches);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
}

/** Whether the media query matches, as it changes; the server renders `onServer`. */
export function useMedia(query: string, onServer: boolean): boolean {
  return useSyncExternalStore(
    (changed) => watchMedia(query, changed),
    () => matchesMedia(query),
    () => onServer,
  );
}
