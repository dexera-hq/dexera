"use client";

import type { WalletId } from "@dexera/api-client";
import { useCallback, useEffect, useState } from "react";
import { leaveIfSignedOut } from "@/lib/login";
import { fetchPortfolio } from "./api";
import { type Outcome, type Period, type PortfolioView, portfolioView, type Side } from "./model";

type State = {
  view: PortfolioView | null;
  loaded: boolean;
  status: "loading" | "ready" | "error";
};

/**
 * The account's portfolio, read again when the query or `revision` changes, such as after a wallet
 * was read. What is shown stays until the next answer, and obsolete answers are dropped.
 */
export function usePortfolio(
  query: { period: Period; search: string; side: Side | "all"; outcome: Outcome },
  wallet: WalletId | null,
  /** Null while it is not known what to ask for. */
  revision: string | null,
) {
  const { period, search, side, outcome } = query;
  const [debounced, setDebounced] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const [state, setState] = useState<State>({ view: null, loaded: false, status: "loading" });
  const [attempt, setAttempt] = useState(0);
  // Read again when `attempt` or `revision` changes.
  useEffect(() => {
    if (revision === null) return;
    const { signal, abort } = withAbort();
    const asked = {
      period,
      search: debounced,
      side: side === "all" ? undefined : side,
      outcome,
      wallet: wallet ?? undefined,
    };
    setState((old) => ({ ...old, status: "loading" }));
    fetchPortfolio(asked, signal)
      .then((snapshot) => {
        if (signal.aborted) return;
        if (snapshot.period !== period) throw new Error("Unexpected portfolio period");
        setState({ view: portfolioView(snapshot), loaded: true, status: "ready" });
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        if (leaveIfSignedOut(error)) setState({ view: null, loaded: false, status: "loading" });
        else setState((old) => ({ ...old, status: "error" }));
      });
    return abort;
  }, [period, debounced, side, outcome, wallet, revision, attempt]);
  const retry = useCallback(() => setAttempt((old) => old + 1), []);
  return { ...state, retry };
}

function withAbort() {
  const controller = new AbortController();
  return { signal: controller.signal, abort: () => controller.abort() };
}
