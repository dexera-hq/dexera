"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { leaveIfSignedOut } from "./login";
import { failureMessage } from "./web-client";

export type Fetched<T> =
  | { kind: "loading" }
  | { kind: "ready"; data: T }
  | { kind: "error"; message: string };

/**
 * What `load` answers, loaded when the component mounts and again on `reload`, which keeps what is
 * shown meanwhile. A failure replaces only a first load.
 */
export function useFetched<T>(load: (signal: AbortSignal) => Promise<T>, fallback: string) {
  const [state, setState] = useState<Fetched<T>>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    const controller = new AbortController();
    latest
      .current(controller.signal)
      .then((data) => setState({ kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || leaveIfSignedOut(error)) return;
        setState((current) =>
          current.kind === "ready"
            ? current
            : { kind: "error", message: failureMessage(error, fallback) },
        );
      });
    return () => controller.abort();
  }, [attempt, fallback]);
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
  return { state, reload, replace };
}
