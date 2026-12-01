/**
 * Where a wallet that lives in this page (local development's) may show what it asks: a step of the
 * connect dialog. Wallets elsewhere have a window of their own, and leave it empty.
 */

let stage: HTMLElement | null = null;
const listeners = new Set<() => void>();

export const currentStage = () => stage;

export function watchStage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setStage(next: HTMLElement | null) {
  stage = next;
  for (const listener of listeners) listener();
}
