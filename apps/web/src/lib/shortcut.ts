import { useEffect, useState } from "react";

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
