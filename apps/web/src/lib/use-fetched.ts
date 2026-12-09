"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { leaveIfSignedOut } from "./login";
import { failureMessage } from "./web-client";

export type Fetched<T> =
  | { kind: "loading" }
  | { kind: "ready"; data: T }
  | { kind: "error"; message: string };

const LOADING: Fetched<never> = { kind: "loading" };

/**
 * What `load` answers, loaded when the component mounts, again on `reload`, and again whenever
 * `key` changes. A reload or a new key keeps what is shown meanwhile, with `pending` true until
 * the new answer arrives, so the page keeps its height. A failure replaces only what was loaded
 * for another key, or nothing, and a new key shows loading in place of an older key's failure.
 */
export function useFetched<T>(
  load: (signal: AbortSignal) => Promise<T>,
  fallback: string,
  key = "",
) {
  const [state, setState] = useState<Fetched<T>>({ kind: "loading" });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  // The key the error shown belongs to: another key's error reads as loading.
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(load);
  latest.current = load;
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    latest
      .current(controller.signal)
      .then((data) => {
        shown.current = key;
        setLoadedKey(key);
        setState({ kind: "ready", data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || leaveIfSignedOut(error)) return;
        setFailedKey(key);
        setState((current) =>
          current.kind === "ready" && shown.current === key
            ? current
            : { kind: "error", message: failureMessage(error, fallback) },
        );
      });
    return () => controller.abort();
  }, [attempt, fallback, key]);
  const reload = useCallback(() => {
    setState((current) => (current.kind === "error" ? { kind: "loading" } : current));
    setAttempt((count) => count + 1);
  }, []);
  const replace = useCallback(
    (change: (data: T) => T) =>
      setState((current) =>
        current.kind === "ready" ? { kind: "ready", data: change(current.data) } : current,
      ),
    [],
  );
  const shownState: Fetched<T> = state.kind === "error" && failedKey !== key ? LOADING : state;
  return {
    state: shownState,
    reload,
    replace,
    pending: state.kind === "ready" && loadedKey !== key,
  };
}
