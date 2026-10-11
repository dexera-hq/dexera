// Incremental kernels that indicators are built from. Each fills `out` (one value per input,
// NaN where there is none yet) from index `from` onward and keeps what came before, so a live
// tick recomputes only the newest values. Kernels read plain number arrays, so they chain: the
// MACD's signal is an EMA of the MACD line, and a custom indicator can reuse any of them.
import { isValue } from "../math";
import type { ChartBar, Values } from "../types";

/** The picked value of each bar, from bar `from` onward. */
export function pick(
  bars: readonly ChartBar[],
  read: (bar: ChartBar) => number,
  out: number[],
  from: number,
) {
  out.length = bars.length;
  for (let index = Math.max(0, from); index < bars.length; index += 1) {
    const bar = bars[index];
    out[index] = bar ? read(bar) : Number.NaN;
  }
}

/** The first index with a value; kernels start counting their period there. */
function firstValid(values: Values): number {
  for (let index = 0; index < values.length; index += 1) {
    if (isValue(values[index])) return index;
  }
  return values.length;
}

/** Simple moving average: the mean of the last `period` values. */
export function smaOf(values: Values, period: number, out: number[], from: number) {
  out.length = values.length;
  const ready = firstValid(values) + period - 1;
  const start = Math.max(0, from);
  for (let index = start; index < Math.min(ready, values.length); index += 1) {
    out[index] = Number.NaN;
  }
  const first = Math.max(start, ready);
  if (first >= values.length) return;
  let sum = 0;
  for (let index = first - period + 1; index <= first; index += 1) sum += values[index] ?? 0;
  out[first] = sum / period;
  for (let index = first + 1; index < values.length; index += 1) {
    sum += (values[index] ?? 0) - (values[index - period] ?? 0);
    out[index] = sum / period;
  }
}

/** Exponential moving average, seeded with the simple average of its first `period` values. */
export function emaOf(values: Values, period: number, out: number[], from: number) {
  out.length = values.length;
  const valid = firstValid(values);
  const seed = valid + period - 1;
  const alpha = 2 / (period + 1);
  let start = Math.max(0, from);
  if (start <= seed) {
    for (let index = start; index < Math.min(seed, values.length); index += 1) {
      out[index] = Number.NaN;
    }
    if (seed >= values.length) return;
    let sum = 0;
    for (let index = valid; index <= seed; index += 1) sum += values[index] ?? 0;
    out[seed] = sum / period;
    start = seed + 1;
  }
  for (let index = start; index < values.length; index += 1) {
    out[index] = alpha * (values[index] ?? 0) + (1 - alpha) * (out[index - 1] ?? 0);
  }
}

/** Population standard deviation over the last `period` values, around `mean` (their SMA). */
export function deviationOf(
  values: Values,
  mean: Values,
  period: number,
  out: number[],
  from: number,
) {
  out.length = values.length;
  for (let index = Math.max(0, from); index < values.length; index += 1) {
    const average = mean[index];
    if (!isValue(average)) {
      out[index] = Number.NaN;
      continue;
    }
    let sum = 0;
    for (let back = index - period + 1; back <= index; back += 1) {
      const difference = (values[back] ?? 0) - average;
      sum += difference * difference;
    }
    out[index] = Math.sqrt(sum / period);
  }
}

/**
 * Relative strength index with Wilder's smoothing. `gains` and `losses` keep the smoothed
 * averages, so a tick recomputes one value.
 */
export function rsiOf(
  values: Values,
  period: number,
  out: number[],
  gains: number[],
  losses: number[],
  from: number,
) {
  out.length = values.length;
  gains.length = values.length;
  losses.length = values.length;
  const valid = firstValid(values);
  const seed = valid + period;
  let start = Math.max(0, from);
  if (start <= seed) {
    let gain = 0;
    let loss = 0;
    for (let index = 0; index < Math.min(seed, values.length); index += 1) {
      out[index] = Number.NaN;
      if (index <= valid) continue;
      const change = (values[index] ?? 0) - (values[index - 1] ?? 0);
      gain += Math.max(change, 0);
      loss += Math.max(-change, 0);
    }
    if (seed >= values.length) return;
    const change = (values[seed] ?? 0) - (values[seed - 1] ?? 0);
    gain += Math.max(change, 0);
    loss += Math.max(-change, 0);
    gains[seed] = gain / period;
    losses[seed] = loss / period;
    out[seed] = strength(gain / period, loss / period);
    start = seed + 1;
  }
  for (let index = start; index < values.length; index += 1) {
    const change = (values[index] ?? 0) - (values[index - 1] ?? 0);
    const gain = ((gains[index - 1] ?? 0) * (period - 1) + Math.max(change, 0)) / period;
    const loss = ((losses[index - 1] ?? 0) * (period - 1) + Math.max(-change, 0)) / period;
    gains[index] = gain;
    losses[index] = loss;
    out[index] = strength(gain, loss);
  }
}

function strength(gain: number, loss: number): number {
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

/** `a - b` for each index, NaN where either is. */
export function differenceOf(a: Values, b: Values, out: number[], from: number) {
  out.length = Math.min(a.length, b.length);
  for (let index = Math.max(0, from); index < out.length; index += 1) {
    out[index] = (a[index] ?? Number.NaN) - (b[index] ?? Number.NaN);
  }
}
