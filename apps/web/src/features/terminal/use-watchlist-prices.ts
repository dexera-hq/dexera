"use client";

import { isWatchlistQuotes, type Watchlist, type WatchlistQuotes } from "@dexera/api-client";
import { type RefObject, useEffect, useState } from "react";
import { goToLogin } from "@/lib/login";
import { sleep } from "@/lib/sleep";
import { WEB_API } from "@/lib/web-api";
import { failureMessage, isSignedOut, webJson, withQuery } from "@/lib/web-client";

/** Poll one saved list, only when its panel and the browser tab are visible. */
export function useWatchlistPrices(
  root: RefObject<HTMLDivElement | null>,
  list: Watchlist | undefined,
) {
  const [visible, setVisible] = useState(false);
  const [feed, setFeed] = useState<WatchlistQuotes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Changed membership invalidates the previous batch, even though the list's id stays stable.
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
    setFeed(null);
    setError(null);
  }, [key]);

  useEffect(() => {
    if (!visible || !id || empty) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      while (!signal.aborted) {
        try {
          const next = await webJson(
            withQuery(WEB_API.watchlistQuotes, { list: id }),
            isWatchlistQuotes,
            { signal },
          );
          if (signal.aborted) return;
          setFeed(next);
          setError(null);
        } catch (failure) {
          if (signal.aborted) return;
          if (isSignedOut(failure)) return goToLogin();
          setError(failureMessage(failure));
        }
        await sleep(5000, signal);
      }
    })();
    return () => controller.abort();
  }, [id, key, empty, visible, attempt]);

  return { feed, error, retry: () => setAttempt((value) => value + 1) };
}
