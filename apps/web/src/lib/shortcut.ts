import { useEffect, useState } from "react";

/** The search key: with Cmd or Ctrl it opens the market search, or focuses an open search's field. */
export const SEARCH_KEY = "K";
/** The undo key: with Cmd or Ctrl it undoes the chart's last drawing change. */
export const UNDO_KEY = "Z";

/**
 * A shortcut's hint with the platform's modifier, such as "⌘ K" on Apple devices and "Ctrl K"
 * elsewhere. The server renders ⌘ and the browser corrects it after hydration, so the markup
 * matches; the key itself is bound to Cmd or Ctrl either way.
 */
export function useShortcut(key: string): string {
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(/mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent)), []);
  return `${mac ? "⌘" : "Ctrl"} ${key}`;
}

/** Whether a key press is the shortcut `useShortcut(key)` shows: Cmd or Ctrl with the key. */
export function isShortcut(event: KeyboardEvent, key: string): boolean {
  return (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === key.toLowerCase();
}
