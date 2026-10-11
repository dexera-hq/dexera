"use client";

import { type InstrumentId, isInstrumentId } from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ChartRegistry, defaultRegistry } from "@/components/chart/registry";
import { defaultSettings, parseDrawings, parseSettings } from "@/components/chart/settings";
import type { ChartSettings, Drawing } from "@/components/chart/types";
import { isRecord } from "@/lib/records";
import { CHART_STORAGE_KEY } from "./chart-storage";

/** Markets whose drawings are kept; the least recently changed are dropped past this. */
export const MAX_MARKETS = 50;
/**
 * How long changes settle before they are stored: a drag through the color picker, which changes
 * the drawing on every move, writes storage once, and other tabs read it once.
 */
const SAVE_DELAY = 400;

/** Each market's drawings, by instrument, in the order they last changed. */
type MarketDrawings = Partial<Record<InstrumentId, readonly Drawing[]>>;

export type StoredChart = { settings: ChartSettings; drawings: MarketDrawings };

const EMPTY: readonly Drawing[] = [];

/** What storage held, keeping only well formed settings and drawings the registry knows. */
export function parseStoredChart(raw: string | null, registry = defaultRegistry): StoredChart {
  let input: unknown = null;
  try {
    input = raw ? JSON.parse(raw) : null;
  } catch {
    input = null;
  }
  const record = isRecord(input) ? input : {};
  const drawings: MarketDrawings = {};
  const stored = record.drawings;
  if (isRecord(stored)) {
    for (const [market, list] of Object.entries(stored).slice(-MAX_MARKETS)) {
      const parsed = isInstrumentId(market) ? parseDrawings(registry, list) : [];
      if (parsed.length > 0) drawings[market] = parsed;
    }
  }
  return { settings: parseSettings(registry, record.settings), drawings };
}

/**
 * The drawings by market with `list` as `market`'s. The market goes last, so the markets changed
 * longest ago are the first dropped past the limit. An empty list stays only for `market`, so the
 * chart gets back the very list it reported, and keeps its undo history, until another changes.
 */
export function withMarketDrawings(
  drawings: MarketDrawings,
  market: InstrumentId,
  list: readonly Drawing[],
): MarketDrawings {
  const entries = Object.entries(drawings).filter(
    ([key, kept]) => key !== market && kept !== undefined && kept.length > 0,
  );
  entries.push([market, list]);
  return Object.fromEntries(entries.slice(-MAX_MARKETS));
}

/** What storage keeps: only the markets that hold drawings. */
export function storedChart(chart: StoredChart): StoredChart {
  const drawings = Object.entries(chart.drawings).filter(([, list]) => list && list.length > 0);
  return { ...chart, drawings: Object.fromEntries(drawings) };
}

/**
 * `current` with what another tab saved taken in. Whatever reads back the same (settings, a
 * market's drawings) keeps its object, so the chart keeps its undo history and a draft for drawings
 * that did not change; the empty list kept for the market on screen stays. `current` itself when
 * nothing changed.
 */
export function adoptStored(
  current: StoredChart,
  incoming: StoredChart,
  registry = defaultRegistry,
): StoredChart {
  // Compared as read back, since a drawing made here and one read from storage order their keys
  // differently.
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const settings = same(parseSettings(registry, current.settings), incoming.settings)
    ? current.settings
    : incoming.settings;
  let changed = settings !== current.settings;
  const drawings: MarketDrawings = {};
  for (const [market, list] of Object.entries(incoming.drawings)) {
    if (!isInstrumentId(market) || !list) continue;
    const own = current.drawings[market];
    const kept = own && same(parseDrawings(registry, own), list) ? own : list;
    if (kept !== own) changed = true;
    drawings[market] = kept;
  }
  for (const [market, own] of Object.entries(current.drawings)) {
    if (!isInstrumentId(market) || !own || market in drawings) continue;
    if (own.length === 0) drawings[market] = own;
    else changed = true;
  }
  return changed ? { settings, drawings } : current;
}

function read(): string | null {
  try {
    return window.localStorage.getItem(CHART_STORAGE_KEY);
  } catch {
    return null;
  }
}

function save(chart: StoredChart) {
  try {
    window.localStorage.setItem(CHART_STORAGE_KEY, JSON.stringify(storedChart(chart)));
  } catch {
    // Private browsing or a full quota: the chart keeps working for this visit.
  }
}

/**
 * The chart's settings and the drawings on `instrument`, kept in this browser so they survive a
 * reload and come back with the market. Read after mount, so the server render stays the default.
 * Pass the registry the chart uses, so stored plugins it does not offer are dropped.
 */
export function useChartPreferences(
  instrument: InstrumentId,
  registry: ChartRegistry = defaultRegistry,
) {
  const [chart, setChart] = useState<StoredChart>(() => ({
    settings: defaultSettings(registry),
    drawings: {},
  }));
  // Set by a change from the chart, so what storage held is never overwritten by the defaults
  // the first render shows before it is read.
  const changed = useRef(false);
  // The chart last shown, which another tab's save is taken into; and what was taken in, which
  // is stored already and so is not saved again.
  const shown = useRef(chart);
  const adopted = useRef<StoredChart | null>(null);
  // The save waiting for changes to settle.
  const pending = useRef<number | undefined>(undefined);

  const flush = useCallback(() => {
    if (pending.current === undefined) return;
    window.clearTimeout(pending.current);
    pending.current = undefined;
    save(shown.current);
  }, []);

  useEffect(() => {
    // A save still waiting goes first, so what is read back is current.
    flush();
    setChart(parseStoredChart(read(), registry));
    // Another tab's save is taken in, so this one never writes back a stale copy over it. It wins
    // over a save still waiting here, so both tabs and storage end up holding the same.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== CHART_STORAGE_KEY && event.key !== null) return;
      window.clearTimeout(pending.current);
      pending.current = undefined;
      const next = adoptStored(shown.current, parseStoredChart(event.newValue, registry), registry);
      if (next === shown.current) return;
      adopted.current = next;
      setChart(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [registry, flush]);

  useEffect(() => {
    shown.current = chart;
    if (!changed.current || chart === adopted.current) return;
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(flush, SAVE_DELAY);
  }, [chart, flush]);

  // A waiting save is written at once when the page is hidden or closed, or the chart leaves.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  const onSettingsChange = useCallback((settings: ChartSettings) => {
    changed.current = true;
    setChart((current) => ({ ...current, settings }));
  }, []);

  const onDrawingsChange = useCallback(
    (list: Drawing[]) => {
      changed.current = true;
      setChart((current) => ({
        ...current,
        drawings: withMarketDrawings(current.drawings, instrument, list),
      }));
    },
    [instrument],
  );

  // The registry too, so the chart offers what the stored settings were read against.
  return {
    registry,
    settings: chart.settings,
    onSettingsChange,
    drawings: chart.drawings[instrument] ?? EMPTY,
    onDrawingsChange,
  };
}
