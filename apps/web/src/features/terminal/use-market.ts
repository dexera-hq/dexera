"use client";

import type { Candle, InstrumentId, Interval, MarketEvent, Ticker } from "@dexera/api-client";
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ChartBar, TradingChartHandle } from "@/components/trading-chart/trading-chart";
import { goToLogin } from "@/lib/login";
import { fetchCandles, marketEvents, RequestFailed } from "./api";

/** Candles loaded first, and per page when scrolling back. */
const PAGE = 300;
/** Candles refetched when a stream starts, to fill in any that closed before it. */
const CATCH_UP = 50;
const MAX_RETRY_MS = 30_000;

export type MarketStatus =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "error"; message: string };

/** Connecting until the first live update, then live; reconnecting while retrying. */
export type Connection = "connecting" | "live" | "reconnecting";

const toBar = (candle: Candle): ChartBar => ({
  time: candle.time_ms / 1000,
  open: candle.open,
  high: candle.high,
  low: candle.low,
  close: candle.close,
  volume: candle.volume,
});

/**
 * The latest ticker, kept outside React state: a tick re-renders only the components that read
 * it with `useTicker`, not the page that owns the market.
 */
export class TickerFeed {
  private value: Ticker | null = null;
  private readonly listeners = new Set<() => void>();

  readonly get = (): Ticker | null => this.value;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  set(next: Ticker | null) {
    if (next === this.value) return;
    this.value = next;
    for (const listener of this.listeners) listener();
  }
}

const noTicker = () => null;

/** The feed's latest ticker; the calling component re-renders on each tick. */
export function useTicker(feed: TickerFeed): Ticker | null {
  return useSyncExternalStore(feed.subscribe, feed.get, noTicker);
}

/**
 * Whether the bars stored before a stream started can be kept as they are, given its first
 * event. They can when nothing closed in between: the event updates the last stored candle, or
 * closes it and starts the next.
 */
export function continuesFrom(
  last: ChartBar | undefined,
  event: Extract<MarketEvent, { type: "update" }>,
): boolean {
  if (!last) return false;
  const candle = event.candle.time_ms / 1000;
  if (candle === last.time) return true;
  return event.closed?.time_ms === last.time * 1000;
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

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * Candle history and live updates for one instrument and interval. History arrives as
 * `bars` (React state, replaced only when history changes); live updates go straight to the
 * chart through `chart`, and the ticker through `ticker` (read it with `useTicker`), so a tick
 * never re-renders the page. Streams reconnect with backoff. Each stream catches up on candles
 * that closed before its first event, which also covers time spent disconnected.
 */
export function useMarket(
  instrument: InstrumentId,
  interval: Interval,
  chart: RefObject<TradingChartHandle | null>,
) {
  const [status, setStatus] = useState<MarketStatus>({ kind: "loading" });
  const [bars, setBars] = useState<readonly ChartBar[]>([]);
  const [ticker] = useState(() => new TickerFeed());
  const [connection, setConnection] = useState<Connection>("connecting");
  const [attempt, setAttempt] = useState(0);
  /** Every bar the chart shows, including live updates, oldest first. */
  const store = useRef<ChartBar[]>([]);
  const paging = useRef({
    loading: false,
    exhausted: false,
    signal: undefined as AbortSignal | undefined,
  });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    store.current = [];
    paging.current = { loading: false, exhausted: false, signal };
    setStatus({ kind: "loading" });
    setBars([]);
    ticker.set(null);
    setConnection("connecting");

    const publish = () => setBars(store.current.slice());

    const upsert = (bar: ChartBar) => {
      const list = store.current;
      const last = list.at(-1);
      if (!last || bar.time > last.time) list.push(bar);
      else if (bar.time === last.time) list[list.length - 1] = bar;
      else return;
      chart.current?.update(bar);
    };

    /**
     * Fills in candles that closed before the stream's first event. Fetched after that event,
     * so every candle older than it is final. When the fresh candles do not reach the stored
     * ones (a long disconnect), the history is reloaded rather than drawn with a hole in it.
     */
    const catchUp = async () => {
      const recent = await fetchCandles({ instrument, interval, limit: CATCH_UP }, signal);
      let next = overlay(store.current, recent.candles.map(toBar));
      if (!next) {
        const series = await fetchCandles({ instrument, interval, limit: PAGE }, signal);
        next = series.candles.map(toBar);
        paging.current.exhausted = false;
      }
      store.current = next;
      publish();
    };

    void (async () => {
      try {
        const series = await fetchCandles({ instrument, interval, limit: PAGE }, signal);
        store.current = series.candles.map(toBar);
        publish();
        setStatus({ kind: "ready" });
      } catch (error) {
        if (error instanceof RequestFailed && error.status === 401) return goToLogin();
        if (!signal.aborted) {
          setStatus({
            kind: "error",
            message: error instanceof RequestFailed ? error.message : "Market data could not load.",
          });
        }
        return;
      }

      let failures = 0;
      while (!signal.aborted) {
        let received = false;
        try {
          for await (const event of marketEvents(instrument, interval, signal)) {
            if (event.type === "error") throw new RequestFailed(event.error.message, 503);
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
          if (error instanceof RequestFailed && error.status === 401) return goToLogin();
          // A 4xx will not fix itself by retrying (for example, an unknown instrument).
          if (error instanceof RequestFailed && error.status >= 400 && error.status < 500) {
            setStatus({ kind: "error", message: error.message });
            return;
          }
          failures += 1;
        }
        setConnection("reconnecting");
        // A stream that ended normally (its time limit) reconnects almost at once.
        const wait = failures === 0 ? 250 : Math.min(MAX_RETRY_MS, 1000 * 2 ** (failures - 1));
        await sleep(wait * (0.8 + Math.random() * 0.4), signal);
      }
    })();

    return () => controller.abort();
  }, [instrument, interval, chart, attempt, ticker]);

  /** Prepends the previous page of history; called as the chart nears the oldest bar. */
  const loadOlder = useCallback(() => {
    const page = paging.current;
    const oldest = store.current[0];
    if (page.loading || page.exhausted || !oldest || !page.signal || page.signal.aborted) return;
    page.loading = true;
    const signal = page.signal;
    fetchCandles({ instrument, interval, limit: PAGE, beforeMs: oldest.time * 1000 }, signal)
      .then((series) => {
        if (signal.aborted) return;
        const first = store.current[0];
        const older = series.candles.map(toBar).filter((bar) => !first || bar.time < first.time);
        if (older.length === 0) {
          page.exhausted = true;
          return;
        }
        store.current = older.concat(store.current);
        setBars(store.current.slice());
      })
      // A failed page is retried on the next scroll.
      .catch(() => undefined)
      .finally(() => {
        page.loading = false;
      });
  }, [instrument, interval]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return { status, bars, ticker, connection, loadOlder, retry };
}
