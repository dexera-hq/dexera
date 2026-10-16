"use client";

import { useSyncExternalStore } from "react";

const preference = "(prefers-reduced-motion: reduce)";
const read = () => window.matchMedia(preference).matches;
const server = () => true;
function subscribe(changed: () => void) {
  const query = window.matchMedia(preference);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

/** Motion's installed hook samples on mount; an OS preference change must also stop a morph. */
export function useExposureMotion() {
  return useSyncExternalStore(subscribe, read, server);
}
