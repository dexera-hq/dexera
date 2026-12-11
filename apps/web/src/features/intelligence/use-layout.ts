"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  type IntelligenceLayout,
  type LayoutAction,
  layoutReducer,
  parseLayout,
  serializeLayout,
} from "./layout-model";

/** Where this browser keeps the overview's layout. Per browser for now: moving it to the account
 *  is the open decision "Chart drawings across devices" (ADR 0027). */
export const LAYOUT_KEY = "dexera.intelligence.layout";

const listeners = new Set<() => void>();
/** The layout when storage is blocked, for as long as the page lives. */
let memory: string | null = null;
/** The last stored text and its layout, so a read answers the same object until it changes. */
let cached: { text: string | null; layout: IntelligenceLayout } | null = null;

function readText(): string | null {
  try {
    return window.localStorage.getItem(LAYOUT_KEY) ?? memory;
  } catch {
    return memory;
  }
}

function read(): IntelligenceLayout {
  const text = readText();
  if (!cached || cached.text !== text) cached = { text, layout: parseLayout(text) };
  return cached.layout;
}

function write(layout: IntelligenceLayout) {
  const text = serializeLayout(layout);
  memory = text;
  try {
    window.localStorage.setItem(LAYOUT_KEY, text);
  } catch {
    // Kept in memory: the layout lasts as long as the page.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab's change shows here too.
  const onStorage = (event: StorageEvent) => {
    if (event.key === LAYOUT_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The server cannot know this browser's layout. */
const unknown = () => null;

/** This browser's layout, null until the page runs, and how to change it. */
export function useLayout() {
  const layout = useSyncExternalStore(subscribe, read, unknown);
  const dispatch = useCallback((action: LayoutAction) => {
    const current = read();
    const next = layoutReducer(current, action);
    if (next !== current) write(next);
  }, []);
  return { layout, dispatch };
}
