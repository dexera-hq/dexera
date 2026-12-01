"use client";

import { API_LIMITS, type Wallet, type WalletId, type WalletSync } from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { leaveIfSignedOut } from "@/lib/login";
import { sleep, withJitter } from "@/lib/sleep";
import { errorCode, isRateLimited, retryAfter } from "@/lib/web-client";
import { fetchWallets, syncStep } from "./api";

/** Steps one run may take. A first read takes a few; this only stops one that never ends. */
const MAX_STEPS = 60;

/** The longest a limit's wait is sat out; past it the page says when to try again. */
const MAX_WAIT_MS = 90_000;

/** What a wallet that waits for the venue says. */
export const BUSY = "Hyperliquid is busy. Continues on its own.";

export type Reading = "idle" | "reading" | "waiting" | "failed";
/** A wallet, with what reading it is doing now. */
export type WalletState = { wallet: Wallet; reading: Reading; until?: number; error?: unknown };

const replaced = (
  list: readonly WalletState[],
  id: WalletId,
  change: (state: WalletState) => WalletState,
) => list.map((state) => (state.wallet.id === id ? change(state) : state));

/** The person's wallets, read on from where they are while the page is open. */
export function useWallets() {
  const [wallets, setWallets] = useState<readonly WalletState[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const runs = useRef(new Map<WalletId, AbortController>());

  const read = useCallback(async (id: WalletId) => {
    if (runs.current.has(id)) return;
    const run = new AbortController();
    runs.current.set(id, run);
    const set = (change: (state: WalletState) => WalletState) => {
      if (!run.signal.aborted) setWallets((list) => list && replaced(list, id, change));
    };
    set(({ wallet }) => ({ wallet, reading: "reading" }));
    try {
      let sync: WalletSync | undefined;
      for (let steps = 0; !sync?.complete && steps < MAX_STEPS; steps += 1) {
        try {
          const latest = await syncStep(id, run.signal);
          sync = latest;
          set(({ wallet }) => ({ wallet: { ...wallet, sync: latest }, reading: "reading" }));
        } catch (failure) {
          // The venue's budget is shared and comes back within a minute: reading goes on then.
          const wait = withJitter(retryAfter(failure));
          if (run.signal.aborted || !isRateLimited(failure) || wait > MAX_WAIT_MS) throw failure;
          const until = Date.now() + wait;
          set(({ wallet }) => ({ wallet, reading: "waiting", until }));
          await sleep(wait, run.signal);
          run.signal.throwIfAborted();
        }
      }
      set(({ wallet }) => ({ wallet, reading: sync?.complete ? "idle" : "failed" }));
    } catch (failure) {
      if (run.signal.aborted || leaveIfSignedOut(failure)) return;
      // Disconnected in another tab.
      if (errorCode(failure) === "unknown_wallet") {
        setWallets((list) => list?.filter(({ wallet }) => wallet.id !== id) ?? null);
      }
      set(({ wallet }) => ({ wallet, reading: "failed", error: failure }));
    } finally {
      if (runs.current.get(id) === run) runs.current.delete(id);
    }
  }, []);

  // Loads the list again when `attempt` changes.
  useEffect(() => {
    const controller = new AbortController();
    const started = runs.current;
    setError(null);
    fetchWallets(controller.signal).then(
      (list) => {
        if (controller.signal.aborted) return;
        setWallets(list.wallets.map((wallet) => ({ wallet, reading: "idle" })));
        // A first read that was cut short goes on.
        for (const wallet of list.wallets) if (!wallet.sync?.complete) void read(wallet.id);
      },
      (failure) => {
        if (!controller.signal.aborted && !leaveIfSignedOut(failure)) setError(failure);
      },
    );
    return () => {
      controller.abort();
      for (const run of started.values()) run.abort();
      started.clear();
    };
  }, [attempt, read]);

  /** Adds a wallet that was just linked, or confirms one, and reads it. */
  const add = useCallback(
    (wallet: Wallet) => {
      setWallets((list) =>
        list?.some((state) => state.wallet.id === wallet.id)
          ? replaced(list, wallet.id, (state) => ({ ...state, wallet }))
          : [...(list ?? []), { wallet, reading: "idle" }],
      );
      void read(wallet.id);
    },
    [read],
  );

  const rename = useCallback((id: WalletId, name: string) => {
    setWallets(
      (list) =>
        list && replaced(list, id, (state) => ({ ...state, wallet: { ...state.wallet, name } })),
    );
  }, []);

  const remove = useCallback((id: WalletId) => {
    runs.current.get(id)?.abort();
    runs.current.delete(id);
    setWallets((list) => list?.filter(({ wallet }) => wallet.id !== id) ?? null);
  }, []);

  const reload = useCallback(() => setAttempt((count) => count + 1), []);

  return {
    wallets,
    error,
    reload,
    read,
    add,
    rename,
    remove,
    full: (wallets?.length ?? 0) >= API_LIMITS.wallets,
  };
}

export type Wallets = ReturnType<typeof useWallets>;
