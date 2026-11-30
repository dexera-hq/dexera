"use client";

import type { Watchlist, WatchlistQuotes } from "@dexera/api-client";
import { type RefObject, useEffect, useState } from "react";
import { followStream, unstalled } from "@/lib/live-stream";
import { failureMessage, isBriefLimit } from "@/lib/web-client";
import { watchlistEvents } from "./api";

/** Prices come every five seconds, so a stream silent for this long is dead. It outlasts the
 *  API's own wait for its provider. */
const STALL_MS = 20_000;
/** Give or take its jitter, prices are asked for again within five seconds of failing. */
const RETRY_MS = 4_000;

/** Follow one saved list's prices, only when its panel and the browser tab are visible. */
export function useWatchlistPrices(
  root: RefObject<HTMLDivElement | null>,
  list: Watchlist | undefined,
) {
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState<{ key: string; feed: WatchlistQuotes } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Changed membership needs a new batch, even though the list's id stays stable. The last one
  // stays on screen meanwhile, so a market added or removed never blanks the others' prices.
  const key = list ? `${list.id}:${list.instruments.join(",")}` : "";
  const id = list?.id;
  const empty = !list?.instruments.length;

  useEffect(() => {
    let intersecting = false;
    const update = () => setVisible(intersecting && document.visibilityState === "visible");
    const observer = new IntersectionObserver((entries) => {
      intersecting = entries.some((entry) => entry.isIntersecting);
      update();
    });
    if (root.current) observer.observe(root.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [root]);

  useEffect(() => {
    setError(null);
  }, [key]);

  useEffect(() => {
    if (!visible || !id || empty) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      const end = await followStream({
        signal,
        open: () => unstalled((live) => watchlistEvents(id, live), signal, STALL_MS),
        receive: (event) => {
          if (event.type !== "quotes") return;
          setLoaded({ key, feed: event });
          setError(null);
        },
        lost: (failure) => {
          if (failure && !isBriefLimit(failure)) setError(failureMessage(failure));
        },
        maxWaitMs: RETRY_MS,
      });
      if (end.kind === "refused") setError(failureMessage(end.error));
    })();
    return () => controller.abort();
  }, [id, key, empty, visible, attempt]);

  // A price the last batch lacks is only missing once the list's own batch has come.
  const current = loaded?.key === key;
  return {
    feed: loaded?.feed ?? null,
    current,
    error,
    retry: () => setAttempt((value) => value + 1),
  };
}
