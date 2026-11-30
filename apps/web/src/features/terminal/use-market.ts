"use client";

import {
  API_ERRORS,
  type Candle,
  type InstrumentId,
  type Interval,
  type MarketUpdate,
  type Ticker,
} from "@dexera/api-client";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { ChartHandle } from "@/components/chart/chart";
import { upsertBar } from "@/components/chart/math";
import type { ChartBar } from "@/components/chart/types";
import { leaveIfSignedOut } from "@/lib/login";
import { reconnectDelay, sleep } from "@/lib/sleep";
import { ValueStore } from "@/lib/value-store";
import { failureMessage, isRefused, requestFailure, retryAfter } from "@/lib/web-client";
import { fetchCandles, marketEvents } from "./api";

/** Candles loaded first, and per page when scrolling back. */
const PAGE = 300;
/** Candles refetched when a stream starts, to fill in any that closed before it. */
const CATCH_UP = 50;

export type MarketStatus =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "error"; message: string };

/**
 * Connecting until the first live update, then live; reconnecting while retrying. A delisted
 * market has history only and no stream.
 */
export type Connection = "connecting" | "live" | "reconnecting" | "history";

/** The API's candle times are milliseconds; the chart's are seconds. */
const chartTime = (ms: number) => ms / 1000;
const apiTime = (seconds: number) => seconds * 1000;

const toBar = (candle: Candle): ChartBar => ({
  time: chartTime(candle.time_ms),
  open: candle.open,
  high: candle.high,
  low: candle.low,
  close: candle.close,
  volume: candle.volume,
});

/** Where scrolling back through history stands, for the stream that is current. */
type Paging = { loading: boolean; exhausted: boolean; signal?: AbortSignal };

/**
 * Whether the bars stored before a stream started can be kept as they are, given its first
 * event. They can when nothing closed in between: the event updates the last stored candle, or
 * closes it and starts the next.
 */
export function continuesFrom(last: ChartBar | undefined, event: MarketUpdate): boolean {
  if (!last) return false;
  if (chartTime(event.candle.time_ms) === last.time) return true;
  return event.closed?.time_ms === apiTime(last.time);
}

/**
 * `stored` with `fresh` (the latest candles, oldest first) laid over it, or `null` when the two
 * do not meet: candles between them are missing, and the history must be reloaded instead.
 */
export function overlay(
  stored: readonly ChartBar[],
  fresh: readonly ChartBar[],
): ChartBar[] | null {
  const first = fresh[0];
  const last = stored.at(-1);
  if (!first) return stored.slice();
  if (!last || first.time > last.time) return null;
  return stored.filter((bar) => bar.time < first.time).concat(fresh);
}

/**
 * Candle history and live updates for one instrument and interval, or history alone when
 * `live` is false (a delisted market, which has no stream). History arrives as
 * `bars` (React state, replaced only when history changes); live updates go straight to the
 * chart through `chart`, and the ticker through `ticker` (read it with `useStoreValue`), so a tick
 * never re-renders the page. Streams reconnect with backoff. Each stream catches up on candles
 * that closed before its first event, which also covers time spent disconnected.
 */
export function useMarket(
  instrument: InstrumentId,
  interval: Interval,
  chart: RefObject<ChartHandle | null>,
  live = true,
) {
  const [status, setStatus] = useState<MarketStatus>({ kind: "loading" });
  const [bars, setBars] = useState<readonly ChartBar[]>([]);
  // The latest ticker: a tick re-renders only what reads it with `useStoreValue`.
  const [ticker] = useState(() => new ValueStore<Ticker>());
  const [connection, setConnection] = useState<Connection>(live ? "connecting" : "history");
  const [attempt, setAttempt] = useState(0);
  /** Every bar the chart shows, including live updates, oldest first. */
  const store = useRef<ChartBar[]>([]);
  const paging = useRef<Paging>({ loading: false, exhausted: false });
  // The chart takes the history at once, so a live bar right after extends it, not the last one.
  const publish = useCallback(() => {
    const snapshot = store.current.slice();
    chart.current?.setBars(snapshot);
    setBars(snapshot);
  }, [chart]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    store.current = [];
    paging.current = { loading: false, exhausted: false, signal };
    setStatus({ kind: "loading" });
    // Empty first, so the chart takes what follows as another series.
    publish();
    ticker.set(null);
    setConnection(live ? "connecting" : "history");

    /** The newest `limit` candles, as chart bars. */
    const latest = async (limit: number) =>
      (await fetchCandles({ instrument, interval, limit }, signal)).candles.map(toBar);

    const upsert = (bar: ChartBar) => {
      if (upsertBar(store.current, bar)) chart.current?.update(bar);
    };

    /**
     * Fills in candles that closed before the stream's first event. Fetched after that event,
     * so every candle older than it is final. When the fresh candles do not reach the stored
     * ones (a long disconnect), the history is reloaded rather than drawn with a hole in it.
     */
    const catchUp = async () => {
      // The store is read once the candles arrive: a page of older ones may have joined meanwhile.
      const recent = await latest(CATCH_UP);
      let next = overlay(store.current, recent);
      if (!next) {
        next = await latest(PAGE);
        paging.current.exhausted = false;
      }
      store.current = next;
      publish();
    };

    void (async () => {
      try {
        store.current = await latest(PAGE);
        publish();
        setStatus({ kind: "ready" });
      } catch (error) {
        if (leaveIfSignedOut(error)) return;
        if (!signal.aborted) {
          setStatus({
            kind: "error",
            message: failureMessage(error, API_ERRORS.market_data_unavailable.error.message),
          });
        }
        return;
      }
      if (!live) return;

      let failures = 0;
      while (!signal.aborted) {
        let received = false;
        let wait = 0;
        try {
          for await (const event of marketEvents(instrument, interval, signal)) {
            if (event.type === "error") throw requestFailure(event.error, 503);
            if (!received && !continuesFrom(store.current.at(-1), event)) await catchUp();
            received = true;
            failures = 0;
            setConnection("live");
            if (event.closed) upsert(toBar(event.closed));
            upsert(toBar(event.candle));
            ticker.set(event.ticker);
          }
          // A stream that ends without a single event is failing, not finishing.
          if (!received) failures += 1;
        } catch (error) {
          if (signal.aborted) return;
          // The session ended: sign in again and come back.
          if (leaveIfSignedOut(error)) return;
          // A 4xx will not fix itself by retrying (for example, an unknown instrument).
          if (isRefused(error)) {
            setStatus({ kind: "error", message: error.message });
            return;
          }
          failures += 1;
          wait = retryAfter(error);
        }
        setConnection("reconnecting");
        // A stream that ended normally (its time limit) reconnects almost at once.
        await sleep(reconnectDelay(failures, undefined, wait), signal);
      }
    })();

    return () => controller.abort();
  }, [instrument, interval, chart, attempt, ticker, publish, live]);

  /** Prepends the previous page of history; called as the chart nears the oldest bar. */
  const loadOlder = useCallback(() => {
    const page = paging.current;
    const oldest = store.current[0];
    if (page.loading || page.exhausted || !oldest || !page.signal || page.signal.aborted) return;
    page.loading = true;
    const signal = page.signal;
    fetchCandles({ instrument, interval, limit: PAGE, before_ms: apiTime(oldest.time) }, signal)
      .then((series) => {
        // Done first: the chart takes the page at once, and a view still near the start asks
        // for the next one.
        page.loading = false;
        // A reload while it was in flight leaves it continuing bars no longer held.
        if (signal.aborted || store.current[0]?.time !== oldest.time) return;
        const older = series.candles.map(toBar).filter((bar) => bar.time < oldest.time);
        if (older.length === 0) {
          page.exhausted = true;
          return;
        }
        store.current = older.concat(store.current);
        publish();
      })
      // A failed page is retried on the next scroll.
      .catch(() => {
        page.loading = false;
      });
  }, [instrument, interval, publish]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return { status, bars, ticker, connection, loadOlder, retry };
}
