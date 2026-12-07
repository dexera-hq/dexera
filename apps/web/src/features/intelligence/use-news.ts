"use client";

import type { InstrumentId, NewsArticle, NewsCategory, NewsCursor } from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { leaveIfSignedOut } from "@/lib/login";
import { failureMessage } from "@/lib/web-client";
import { fetchNews } from "./api";
import type { DaySpan } from "./day";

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

  // `attempt` asks for the page again. A new filter keeps the stories shown until the next ones
  // arrive; a new day shows the skeleton.
  const shownDay = useRef(start);
  useEffect(() => {
    const controller = new AbortController();
    const sameDay = shownDay.current === start;
    shownDay.current = start;
    setState((current) => (sameDay && current.kind === "ready" ? current : { kind: "loading" }));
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
  }, [query, attempt]);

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
