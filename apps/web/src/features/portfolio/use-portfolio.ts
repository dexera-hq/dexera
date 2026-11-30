"use client";

import { API_ERRORS, type PortfolioSnapshot } from "@dexera/api-client";
import { useCallback, useEffect, useState } from "react";
import { followStream } from "@/lib/live-stream";
import { leaveIfSignedOut } from "@/lib/login";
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
    const signedOut = () => setState({ view: null, loaded: false, status: "loading" });
    void (async () => {
      try {
        publish(await fetchPortfolio(query, signal));
      } catch (error) {
        if (signal.aborted) return;
        if (leaveIfSignedOut(error)) return signedOut();
        setState((old) => ({ ...old, status: "error" }));
        return;
      }
      const end = await followStream({
        signal,
        open: () => portfolioEvents(query, signal),
        receive: (event) => {
          if (event.type === "snapshot") publish(event.snapshot);
        },
        lost: () => setState((old) => ({ ...old, status: "reconnecting" })),
      });
      if (end.kind === "signed_out") signedOut();
      if (end.kind === "refused") setState((old) => ({ ...old, status: "error" }));
    })();
    return () => controller.abort();
  }, [period, debounced, side, outcome, attempt]);
  const retry = useCallback(() => setAttempt((old) => old + 1), []);
  return { ...state, retry, message: API_ERRORS.portfolio_unavailable.error.message };
}
