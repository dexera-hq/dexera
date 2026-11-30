"use client";

import {
  API_LIMITS,
  type InstrumentId,
  isWatchlists,
  type Watchlist,
  type Watchlists,
} from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { goToLogin } from "@/lib/login";
import { cleanText } from "@/lib/text";
import { WEB_API } from "@/lib/web-api";
import { failureMessage, isRateLimited, isSignedOut, retryAfter, webJson } from "@/lib/web-client";
import { FAVORITES, watchlistNameProblem } from "./watchlists";

/** Account state only. Prices have a separate read loop and never save this document. */
export function useWatchlists() {
  const [document, setDocument] = useState<Watchlists | null>(null);
  const current = useRef<Watchlists | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  // Until when a limit holds saves back; its error leaves then.
  const [limited, setLimited] = useState<number | null>(null);
  const blocked = useRef(false);
  const generation = useRef(0);
  const read = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    if (saving.current) return;
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    const version = ++generation.current;
    setLoading(true);
    try {
      const next = await webJson(WEB_API.watchlists, isWatchlists, { signal: controller.signal });
      if (version !== generation.current) return;
      if (!current.current || next.revision >= current.current.revision) {
        current.current = next;
        setDocument(next);
      }
      blocked.current = false;
      setConflict(false);
      setError(null);
    } catch (failure) {
      if (controller.signal.aborted || version !== generation.current) return;
      if (isSignedOut(failure)) return goToLogin();
      setError(failureMessage(failure));
    } finally {
      if (version === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    const onFocus = () => {
      if (!blocked.current) void reload();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      ++generation.current;
      read.current?.abort();
      window.removeEventListener("focus", onFocus);
    };
  }, [reload]);

  useEffect(() => {
    if (limited === null) return;
    const timer = window.setTimeout(() => {
      setLimited(null);
      if (!blocked.current) setError(null);
    }, limited - Date.now());
    return () => window.clearTimeout(timer);
  }, [limited]);

  const edit = useCallback(async (change: (lists: Watchlist[]) => Watchlist[]) => {
    if (saving.current) throw new Error("Wait for the current save to finish.");
    if (!current.current || blocked.current) throw new Error("Reload watchlists before editing.");
    const body = { ...current.current, lists: change(current.current.lists) };
    // Invalidate any older load before it can replace this save's answer.
    ++generation.current;
    read.current?.abort();
    saving.current = true;
    setBusy(true);
    setLoading(false);
    setError(null);
    setLimited(null);
    try {
      const next = await webJson(WEB_API.watchlists, isWatchlists, { method: "PUT", json: body });
      current.current = next;
      setDocument(next);
      return next;
    } catch (failure) {
      if (isSignedOut(failure)) goToLogin();
      setError(failureMessage(failure));
      // A limit stored nothing, so there is nothing to reload.
      if (isRateLimited(failure)) {
        setLimited(Date.now() + retryAfter(failure));
        throw failure;
      }
      blocked.current = true;
      // A timeout can have committed. Reload before any retry, as for an explicit conflict.
      setConflict(true);
      throw failure;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }, []);

  const toggle = useCallback(
    (list: string, instrument: InstrumentId) =>
      edit((lists) =>
        lists.map((item) => {
          if (item.id !== list) return item;
          const included = item.instruments.includes(instrument);
          if (!included && item.instruments.length >= API_LIMITS.watchlist_markets)
            throw new Error(`Keep each list to ${API_LIMITS.watchlist_markets} markets.`);
          return {
            ...item,
            instruments: included
              ? item.instruments.filter((id) => id !== instrument)
              : [...item.instruments, instrument],
          };
        }),
      ),
    [edit],
  );

  const create = useCallback(
    async (value: string) => {
      const id = crypto.randomUUID();
      await edit((lists) => {
        const problem = watchlistNameProblem(value, lists);
        if (problem) throw new Error(problem);
        if (lists.length >= API_LIMITS.watchlists)
          throw new Error(`Keep up to ${API_LIMITS.watchlists} lists, including Favorites.`);
        return [...lists, { id, name: cleanText(value), instruments: [] }];
      });
      return id;
    },
    [edit],
  );

  const rename = useCallback(
    (id: string, name: string) =>
      edit((lists) => {
        const problem = watchlistNameProblem(name, lists, id);
        if (problem) throw new Error(problem);
        return lists.map((list) =>
          list.id === id && id !== FAVORITES ? { ...list, name: cleanText(name) } : list,
        );
      }),
    [edit],
  );

  const remove = useCallback(
    (id: string) =>
      edit((lists) => lists.filter((list) => list.id === FAVORITES || list.id !== id)),
    [edit],
  );
  return {
    document,
    busy,
    loading,
    error,
    limited: limited !== null,
    conflict,
    reload,
    toggle,
    create,
    rename,
    remove,
  };
}

export type WatchlistState = ReturnType<typeof useWatchlists>;
