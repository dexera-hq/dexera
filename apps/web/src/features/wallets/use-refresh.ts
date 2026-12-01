"use client";

import { useEffect, useRef } from "react";
import { MINUTE_MS } from "@/lib/time";
import type { Wallets } from "./use-wallets";

const REFRESH_MS = 5 * MINUTE_MS;

/** Reads every wallet again when it is five minutes old, while the page is looked at. */
export function useRefresh({ wallets, read }: Wallets) {
  const latest = useRef(wallets);
  useEffect(() => {
    latest.current = wallets;
  });
  const known = wallets !== null;
  useEffect(() => {
    if (!known) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      for (const { wallet, reading } of latest.current ?? []) {
        // A failed read waits for its button or the next visit, so an outage is not hammered.
        const due = wallet.sync?.complete && now - wallet.sync.as_of_ms >= REFRESH_MS;
        if (due && reading === "idle") void read(wallet.id);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, MINUTE_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [known, read]);
}
