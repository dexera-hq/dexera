"use client";

import { useCallback, useState } from "react";
import { leaveIfSignedOut } from "./login";
import { useFetched } from "./use-fetched";
import { failureMessage } from "./web-client";

/** Some of a list, newest first, and whether older items exist. */
export type Page<Item> = { items: readonly Item[]; hasMore: boolean };

/** Loads the items before an id, or the newest. */
export type LoadPage<Item extends { id: number }> = (
  before: Item["id"] | undefined,
  signal?: AbortSignal,
) => Promise<Page<Item>>;

/** A list that loads a page at a time, as `useFetched` loads the first. */
export function usePaged<Item extends { id: number }>(load: LoadPage<Item>, fallback: string) {
  const { state, reload, replace } = useFetched((signal) => load(undefined, signal), fallback);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const last = state.kind === "ready" && state.data.hasMore ? state.data.items.at(-1) : undefined;
  const loadOlder = async () => {
    if (!last || pending) return;
    setPending(true);
    setProblem(null);
    try {
      const page = await load(last.id);
      replace(({ items }) => ({ ...page, items: [...items, ...page.items] }));
    } catch (error) {
      if (!leaveIfSignedOut(error)) setProblem(failureMessage(error, fallback));
    } finally {
      setPending(false);
    }
  };
  const change = useCallback(
    (to: (items: readonly Item[]) => readonly Item[]) =>
      replace((page) => ({ ...page, items: to(page.items) })),
    [replace],
  );
  return { state, reload, change, older: { pending, problem, more: !!last, load: loadOlder } };
}
