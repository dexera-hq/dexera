/** Whether focus has fallen to the page: nothing, or the page's body, holds it. */
export function focusFell(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body;
}

/**
 * Where focus goes as a layer without a trigger closes, for Radix's `onCloseAutoFocus`: to
 * `target`, unless focus has already moved on (to a layer opening in its place, or the plot).
 */
export function focusOnClose(event: Event, target: HTMLElement | null | undefined) {
  event.preventDefault();
  if (focusFell()) target?.focus();
}
