"use client";

import { API_ERRORS, type PortfolioSnapshot } from "@dexera/api-client";
import { useCallback, useEffect, useState } from "react";
import { goToLogin } from "@/lib/login";
import { reconnectDelay, sleep } from "@/lib/sleep";
import { isRefused, isSignedOut, RequestFailed } from "@/lib/web-client";
import { fetchPortfolio, portfolioEvents } from "./api";
import { type Outcome, type Period, type PortfolioView, portfolioView, type Side } from "./model";

type State = {
  view: PortfolioView | null;
  loaded: boolean;
  status: "loading" | "ready" | "error" | "reconnecting";
};

/** Keep the last good snapshot while reconnecting; cancel every obsolete query and stream. */
export function usePortfolio(period: Period, search: string, side: Side | "all", outcome: Outcome) {
  const [debounced, setDebounced] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const [state, setState] = useState<State>({ view: null, loaded: false, status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const query = { period, search: debounced, side: side === "all" ? undefined : side, outcome };
    let newest = -1;
    setState((old) => ({ ...old, status: "loading" }));
    const publish = (snapshot: PortfolioSnapshot) => {
      if (signal.aborted || snapshot.observed_at_ms < newest) return;
      if (snapshot.period !== period) throw new Error("Unexpected portfolio period");
      const view = portfolioView(snapshot);
      newest = snapshot.observed_at_ms;
      setState({ view, loaded: true, status: "ready" });
    };
    const signedOut = (error: unknown) => {
      if (!isSignedOut(error)) return false;
      setState({ view: null, loaded: false, status: "loading" });
      goToLogin();
      return true;
    };
    void (async () => {
      try {
        publish(await fetchPortfolio(query, signal));
      } catch (error) {
        if (signal.aborted || signedOut(error)) return;
        setState((old) => ({ ...old, status: "error" }));
        return;
      }
      let failures = 0;
      while (!signal.aborted) {
        let received = false;
        try {
          for await (const event of portfolioEvents(query, signal)) {
            if (signal.aborted) return;
            if (event.type === "error")
              throw new RequestFailed(
                event.error.message,
                event.error.code === "unauthenticated" ? 401 : 503,
                event.error.code,
              );
            if (event.type === "snapshot") {
              publish(event.snapshot);
              received = true;
              failures = 0;
            }
          }
          if (!received) failures += 1;
        } catch (error) {
          if (signal.aborted || signedOut(error)) return;
          if (isRefused(error)) {
            setState((old) => ({ ...old, status: "error" }));
            return;
          }
          failures += 1;
        }
        if (signal.aborted) return;
        setState((old) => ({ ...old, status: "reconnecting" }));
        await sleep(reconnectDelay(failures), signal);
      }
    })();
    return () => controller.abort();
  }, [period, debounced, side, outcome, attempt]);
  const retry = useCallback(() => setAttempt((old) => old + 1), []);
  return { ...state, retry, message: API_ERRORS.portfolio_unavailable.error.message };
}
