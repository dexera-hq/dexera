import type { MouseEvent } from "react";

/** A plain primary click, one the page may handle in place. A click that opens a new tab or
 *  window, or one already handled, is left to the browser, so a link still works as a link. */
export function isPlainClick(event: MouseEvent<HTMLAnchorElement>) {
  return !(
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}
