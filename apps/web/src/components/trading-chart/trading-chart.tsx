"use client";

import type { IChartApi, ISeriesApi, LogicalRange, Time, UTCTimestamp } from "lightweight-charts";
import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import { type ChartTheme, chartTheme } from "./theme";
import styles from "./trading-chart.module.css";

/**
 * One candle. `time` is the open time in Unix seconds. This type, not the charting library's,
 * is the component's contract, so the renderer can be replaced without touching callers.
 */
export type ChartBar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type TradingChartHandle = {
  /** Replaces the last bar when `time` matches it, or appends a newer one. Older bars are ignored. */
  update: (bar: ChartBar) => void;
};

export interface TradingChartProps {
  /**
   * Oldest first. A new array whose newest bar matches the old one's keeps the view (older
   * history was prepended or bars were corrected); any other change shows the latest bars.
   */
  bars: readonly ChartBar[];
  /** Digits after the decimal point on the price scale. */
  precision: number;
  /** Accessible name, such as "BTC-PERP, 1h candles". */
  label: string;
  /** Called when the view nears the oldest loaded bar, to load more history. */
  onReachStart?: () => void;
  ref?: Ref<TradingChartHandle>;
}

type Chart = {
  chart: IChartApi;
  candles: ISeriesApi<"Candlestick">;
  volume: ISeriesApi<"Histogram">;
  theme: ChartTheme;
};

/** What the chart currently draws: the last `bars` set plus live updates since. */
type Drawn = { bars: readonly ChartBar[]; count: number; lastTime: number | undefined };

/** Bars from the oldest loaded one that trigger loading more history. */
const REACH_START_BARS = 20;
const timeOf = (bar: ChartBar) => bar.time as UTCTimestamp;

function volumeOf(bar: ChartBar, theme: ChartTheme) {
  return {
    time: timeOf(bar),
    value: bar.volume,
    color: bar.close >= bar.open ? theme.upVolume : theme.downVolume,
  };
}

function candleOf(bar: ChartBar) {
  return { time: timeOf(bar), open: bar.open, high: bar.high, low: bar.low, close: bar.close };
}

const localTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const tickFormats = [
  new Intl.DateTimeFormat(undefined, { year: "numeric" }),
  new Intl.DateTimeFormat(undefined, { month: "short" }),
  new Intl.DateTimeFormat(undefined, { day: "numeric" }),
  new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }),
  new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
];
const date = (time: Time) => new Date((time as number) * 1000);

/**
 * Candlestick chart with volume, drawn by TradingView Lightweight Charts (Apache-2.0; the
 * attribution logo stays on as its licence asks). The library loads on the client only.
 */
export function TradingChart({ bars, precision, label, onReachStart, ref }: TradingChartProps) {
  const container = useRef<HTMLDivElement>(null);
  const api = useRef<Chart | null>(null);
  const drawn = useRef<Drawn>({ bars: [], count: 0, lastTime: undefined });
  const latest = useRef({ bars, precision, onReachStart });
  latest.current = { bars, precision, onReachStart };

  useImperativeHandle(ref, () => ({
    update(bar) {
      const current = api.current;
      const state = drawn.current;
      if (!current || state.lastTime === undefined || bar.time < state.lastTime) return;
      current.candles.update(candleOf(bar));
      current.volume.update(volumeOf(bar, current.theme));
      if (bar.time > state.lastTime) state.count += 1;
      state.lastTime = bar.time;
    },
  }));

  useEffect(() => {
    let disposed = false;
    const element = container.current;
    if (!element) return;
    void import("lightweight-charts").then(
      ({ CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, createChart }) => {
        if (disposed) return;
        const theme = chartTheme(element);
        const chart = createChart(element, {
          autoSize: true,
          layout: {
            background: { type: ColorType.Solid, color: theme.background },
            textColor: theme.text,
            fontFamily: theme.font,
            attributionLogo: true,
          },
          grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
          crosshair: {
            mode: CrosshairMode.Normal,
            vertLine: { color: theme.crosshair, labelBackgroundColor: theme.crosshair },
            horzLine: { color: theme.crosshair, labelBackgroundColor: theme.crosshair },
          },
          rightPriceScale: { borderColor: theme.border },
          timeScale: {
            borderColor: theme.border,
            timeVisible: true,
            secondsVisible: false,
            rightOffset: 6,
            tickMarkFormatter: (time: Time, type: number) => tickFormats[type]?.format(date(time)),
          },
          localization: { timeFormatter: (time: Time) => localTime.format(date(time)) },
        });
        const candles = chart.addSeries(CandlestickSeries, {
          upColor: theme.up,
          downColor: theme.down,
          borderUpColor: theme.up,
          borderDownColor: theme.down,
          wickUpColor: theme.up,
          wickDownColor: theme.down,
          priceLineColor: theme.crosshair,
        });
        candles.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.24 } });
        const volume = chart.addSeries(HistogramSeries, {
          priceFormat: { type: "volume" },
          priceScaleId: "volume",
          lastValueVisible: false,
          priceLineVisible: false,
        });
        volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        chart.timeScale().subscribeVisibleLogicalRangeChange((range: LogicalRange | null) => {
          if (range && range.from < REACH_START_BARS) latest.current.onReachStart?.();
        });
        api.current = { chart, candles, volume, theme };
        applyPrecision(api.current, latest.current.precision);
        show(api.current, drawn.current, latest.current.bars);
      },
    );
    return () => {
      disposed = true;
      api.current?.chart.remove();
      api.current = null;
      drawn.current = { bars: [], count: 0, lastTime: undefined };
    };
  }, []);

  useEffect(() => {
    if (api.current) show(api.current, drawn.current, bars);
  }, [bars]);

  useEffect(() => {
    if (api.current) applyPrecision(api.current, precision);
  }, [precision]);

  return (
    <div className={styles.chart} role="figure" aria-label={label}>
      <div ref={container} className={styles.canvas} />
    </div>
  );
}

function applyPrecision({ candles }: Chart, precision: number) {
  candles.applyOptions({
    priceFormat: { type: "price", precision, minMove: 10 ** -precision },
  });
}

function show(current: Chart, drawn: Drawn, bars: readonly ChartBar[]) {
  if (drawn.bars === bars) return;
  const timeScale = current.chart.timeScale();
  const sameEnd = drawn.count > 0 && bars.at(-1)?.time === drawn.lastTime;
  const range = sameEnd ? timeScale.getVisibleLogicalRange() : null;
  const added = bars.length - drawn.count;
  current.candles.setData(bars.map(candleOf));
  current.volume.setData(bars.map((bar) => volumeOf(bar, current.theme)));
  Object.assign(drawn, { bars, count: bars.length, lastTime: bars.at(-1)?.time });
  if (range) {
    // Older bars were prepended: shift the view by as many bars so it does not jump.
    timeScale.setVisibleLogicalRange({ from: range.from + added, to: range.to + added });
  } else {
    timeScale.scrollToRealTime();
  }
}
