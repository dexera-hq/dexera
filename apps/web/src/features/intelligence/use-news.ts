"use client";

import type {
  InstrumentId,
  NewsArticle,
  NewsCategory,
  NewsCursor,
  NewsSourceId,
  NewsWindow,
} from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { leaveIfSignedOut } from "@/lib/login";
import { DAY_MS } from "@/lib/time";
import { failureMessage } from "@/lib/web-client";
import { fetchNews } from "./api";

export const WINDOW_MS: Record<NewsWindow, number> = { day: DAY_MS, week: 7 * DAY_MS };

export type NewsFilter = {
  window: NewsWindow;
  category: NewsCategory | null;
  market: InstrumentId | null;
  source: NewsSourceId | null;
};

export type NewsState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      articles: NewsArticle[];
      next: NewsCursor | null;
      /** A further page is on its way, or failed with this message. */
      more: "idle" | "loading" | { failed: string };
    };

const FALLBACK = "We couldn't load the news. Try again.";

/** Stories matching `filter`, newest first, a page at a time. A new filter starts over. */
export function useNews(filter: NewsFilter) {
  const [state, setState] = useState<NewsState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const since = useRef(0);
  const { window, category, market, source } = filter;
  const query = useCallback(
    (before?: NewsCursor) => ({
      categories: category ?? undefined,
      market: market ?? undefined,
      source: source ?? undefined,
      since_ms: since.current,
      before,
    }),
    [category, market, source],
  );

  // `attempt` asks for the page again.
  useEffect(() => {
    const controller = new AbortController();
    since.current = Math.max(0, Date.now() - WINDOW_MS[window]);
    setState((current) => (current.kind === "ready" ? current : { kind: "loading" }));
    fetchNews(query(), controller.signal)
      .then((page) =>
        setState({
          kind: "ready",
          articles: page.articles,
          next: page.next ?? null,
          more: "idle",
        }),
      )
      .catch((error: unknown) => {
        if (controller.signal.aborted || leaveIfSignedOut(error)) return;
        setState({ kind: "error", message: failureMessage(error, FALLBACK) });
      });
    return () => controller.abort();
  }, [window, query, attempt]);

  const more = useRef<AbortController | null>(null);
  useEffect(() => () => more.current?.abort(), []);
  const loadMore = useCallback(() => {
    if (state.kind !== "ready" || !state.next || state.more === "loading") return;
    const controller = new AbortController();
    more.current?.abort();
    more.current = controller;
    const cursor = state.next;
    setState({ ...state, more: "loading" });
    fetchNews(query(cursor), controller.signal)
      .then((page) =>
        setState((current) =>
          current.kind === "ready" && current.next === cursor
            ? {
                kind: "ready",
                articles: [...current.articles, ...page.articles],
                next: page.next ?? null,
                more: "idle",
              }
            : current,
        ),
      )
      .catch((error: unknown) => {
        if (controller.signal.aborted || leaveIfSignedOut(error)) return;
        setState((current) =>
          current.kind === "ready"
            ? { ...current, more: { failed: failureMessage(error, FALLBACK) } }
            : current,
        );
      });
  }, [state, query]);

  const reload = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((count) => count + 1);
  }, []);

  return { state, loadMore, reload };
}
