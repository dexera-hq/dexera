"use client";

import type { WalletHoldingsSnapshot } from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { leaveIfSignedOut } from "@/lib/login";
import { failureMessage } from "@/lib/web-client";
import { fetchWalletPositions } from "./api";

export type WalletPositionsState = {
  snapshot: WalletHoldingsSnapshot | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
};

/**
 * Reads stored wallet positions, open orders and margin health whenever linked wallets sync.
 * Coalesces rapid sync steps into one in-flight request (aborting only on unmount) and skips
 * network requests while the account has no linked wallets.
 */
export function useWalletPositions(revision: string, hasWallets: boolean): WalletPositionsState {
  const [snapshot, setSnapshot] = useState<WalletHoldingsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const lifecycle = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const pending = useRef(false);
  const active = useRef(hasWallets);
  active.current = hasWallets;

  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    return () => {
      controller.abort();
      lifecycle.current = null;
      inFlight.current = false;
      pending.current = false;
    };
  }, []);

  const run = useCallback(() => {
    const controller = lifecycle.current;
    if (!controller || controller.signal.aborted || !active.current) return;
    if (inFlight.current) {
      pending.current = true;
      return;
    }
    inFlight.current = true;
    pending.current = false;
    setLoading(true);
    setError(null);
    fetchWalletPositions(controller.signal).then(
      (data) => {
        inFlight.current = false;
        if (controller.signal.aborted || !active.current) return;
        setSnapshot(data);
        setLoading(false);
        if (pending.current) run();
      },
      (failure) => {
        inFlight.current = false;
        if (controller.signal.aborted || leaveIfSignedOut(failure) || !active.current) return;
        setError(failureMessage(failure));
        setLoading(false);
        if (pending.current) run();
      },
    );
  }, []);

  useEffect(() => {
    if (!hasWallets) {
      pending.current = false;
      setSnapshot(null);
      setError(null);
      setLoading(false);
      return;
    }
    void revision;
    void attempt;
    run();
  }, [revision, hasWallets, attempt, run]);

  const reload = useCallback(() => setAttempt((count) => count + 1), []);

  return { snapshot, loading, error, reload };
}
