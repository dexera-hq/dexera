"use client";

import type { WalletId } from "@dexera/api-client";
import { useCallback, useEffect, useState } from "react";
import { leaveIfSignedOut } from "@/lib/login";
import { fetchPortfolio } from "./api";
import {
  type Outcome,
  type Period,
  type PortfolioView,
  portfolioView,
  type Side,
  type Trade,
  type TradeHistory,
  tradeHistory,
} from "./model";

type State = {
  view: PortfolioView | null;
  history: TradeHistory | null;
  /** Whose figures they are. */
  wallet: WalletId | null;
  loaded: boolean;
  status: "loading" | "ready" | "error";
};

const NOTHING: State = {
  view: null,
  history: null,
  wallet: null,
  loaded: false,
  status: "loading",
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
  initialTrade?: Trade["replay"],
) {
  const { period, search, side, outcome } = query;
  const [debounced, setDebounced] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const key = JSON.stringify([wallet, period, debounced, side, outcome]);
  const [page, setPage] = useState({ key: "", offset: 0 });
  const offset = page.key === key ? page.offset : 0;
  const anchor =
    page.key !== key &&
    period === "all" &&
    !debounced &&
    side === "all" &&
    outcome === "all" &&
    initialTrade?.wallet === wallet
      ? initialTrade?.number
      : undefined;
  const setOffset = (offset: number) => setPage({ key, offset });
  const [state, setState] = useState<State>(NOTHING);
  const [attempt, setAttempt] = useState(0);
  // Read again when `attempt` or `revision` changes.
  useEffect(() => {
    if (revision === null) return;
    const { signal, abort } = withAbort();
    const asked = {
      period,
      at_trade: anchor,
      search: debounced,
      offset,
      side: side === "all" ? undefined : side,
      outcome,
      wallet: wallet ?? undefined,
    };
    setState((old) => ({ ...old, status: "loading" }));
    fetchPortfolio(asked, signal)
      .then((snapshot) => {
        if (signal.aborted) return;
        if (snapshot.period !== period) throw new Error("Unexpected portfolio period");
        const history = tradeHistory(snapshot);
        setState({
          view: portfolioView(snapshot, history),
          history,
          wallet,
          loaded: true,
          status: "ready",
        });
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        if (leaveIfSignedOut(error)) setState(NOTHING);
        else
          setState((old) => ({
            ...(old.wallet === wallet ? old : NOTHING),
            status: "error",
          }));
      });
    return abort;
  }, [period, debounced, side, outcome, wallet, revision, attempt, offset, anchor]);
  const retry = useCallback(() => setAttempt((old) => old + 1), []);
  // One wallet's figures never stand under another's name.
  const shown: State = state.wallet === wallet || !state.loaded ? state : NOTHING;
  return { ...shown, retry, setOffset };
}

function withAbort() {
  const controller = new AbortController();
  return { signal: controller.signal, abort: () => controller.abort() };
}
