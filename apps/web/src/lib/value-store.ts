import { useSyncExternalStore } from "react";

/**
 * One changing value kept outside React state, such as the latest ticker or the chart's legend:
 * a change re-renders only the components that read it with `useStoreValue`, not the one that
 * owns the store.
 */
export class ValueStore<Value> {
  private value: Value | null = null;
  private readonly listeners = new Set<() => void>();

  readonly get = (): Value | null => this.value;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  set(next: Value | null) {
    if (next === this.value) return;
    this.value = next;
    for (const listener of this.listeners) listener();
  }
}

/** The server renders without a value. */
const none = () => null;

/** The store's value; the calling component re-renders when it changes. */
export function useStoreValue<Value>(store: ValueStore<Value>): Value | null {
  return useSyncExternalStore(store.subscribe, store.get, none);
}
