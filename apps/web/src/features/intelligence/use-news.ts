"use client";

import type { InstrumentId, NewsArticle, NewsCategory, NewsCursor } from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { leaveIfSignedOut } from "@/lib/login";
import { failureMessage } from "@/lib/web-client";
import { fetchNews } from "./api";
import type { DaySpan } from "./day";
import { withNewest } from "./news-list";

export type NewsFilter = {
  span: DaySpan;
  categories: NewsCategory[];
  markets: InstrumentId[];
};

export type NewsState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      /** The filter the stories match, as `keyOf` writes it. */
      key: string;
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
  const { span } = filter;
  // Lists compare by value, so a new array with the same items is the same filter.
  const categories = filter.categories.join(",");
  const markets = filter.markets.join(",");
  const { start, end } = span;
  const key = `${start}/${end}/${categories}/${markets}`;
  const query = useCallback(
    (before?: NewsCursor) => ({
      categories: categories || undefined,
      markets: markets || undefined,
      since_ms: start,
      until_ms: end,
      before,
    }),
    [categories, markets, start, end],
  );

  // Older pages and quiet refreshes in flight. A new filter or day cancels both.
  const more = useRef<AbortController | null>(null);
  const fresh = useRef<AbortController | null>(null);
  const cancelSide = useCallback(() => {
    more.current?.abort();
    fresh.current?.abort();
  }, []);
  useEffect(() => cancelSide, [cancelSide]);

  // `attempt` asks for the page again. A new filter keeps the stories shown until the next ones
  // arrive; a new day shows the skeleton.
  const shownDay = useRef(start);
  useEffect(() => {
    cancelSide();
    const controller = new AbortController();
    const sameDay = shownDay.current === start;
    shownDay.current = start;
    setState((current) => (sameDay && current.kind === "ready" ? current : { kind: "loading" }));
    fetchNews(query(), controller.signal)
      .then((page) =>
        setState({
          kind: "ready",
          key,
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
  }, [query, key, attempt, cancelSide]);

  const loadMore = useCallback(() => {
    // While another filter's stories are on their way, the shown cursor belongs to the old one.
    if (state.kind !== "ready" || state.key !== key || !state.next || state.more === "loading") {
      return;
    }
    const controller = new AbortController();
    more.current?.abort();
    more.current = controller;
    const cursor = state.next;
    setState({ ...state, more: "loading" });
    fetchNews(query(cursor), controller.signal)
      .then((page) =>
        setState((current) =>
          current.kind === "ready" && current.key === key && current.next === cursor
            ? {
                ...current,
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
          current.kind === "ready" && current.key === key
            ? { ...current, more: { failed: failureMessage(error, FALLBACK) } }
            : current,
        );
      });
  }, [state, key, query]);

  /** Starts over with the skeleton, after a failure. */
  const reload = useCallback(() => {
    cancelSide();
    setState({ kind: "loading" });
    setAttempt((count) => count + 1);
  }, [cancelSide]);

  /**
   * Reads the newest page again without disturbing the reader: new stories join the list, and the
   * older ones loaded and the scroll position stay. A list that failed is read again in full.
   */
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  }, [state]);
  const refresh = useCallback(() => {
    const shown = latest.current;
    if (shown.kind === "error") {
      reload();
      return;
    }
    if (shown.kind !== "ready" || shown.key !== key) return;
    const controller = new AbortController();
    fresh.current?.abort();
    fresh.current = controller;
    fetchNews(query(), controller.signal)
      .then((page) =>
        setState((current) => {
          if (current.kind !== "ready" || current.key !== key) return current;
          const list = withNewest(current, page);
          if (list === current) return current;
          // A page of older stories asked for after the replaced ones no longer follows them.
          const more = list.next === current.next ? current.more : "idle";
          return { ...current, ...list, more };
        }),
      )
      .catch((error: unknown) => {
        // The stories shown stay; the next refresh tries again.
        if (controller.signal.aborted) return;
        leaveIfSignedOut(error);
      });
  }, [key, query, reload]);

  return { state, loadMore, reload, refresh };
}
