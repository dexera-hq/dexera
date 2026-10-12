import type { assetCurves } from "./analytics";

export type AssetSeries = ReturnType<typeof assetCurves>[number];
export const MAX_VISIBLE_ASSETS = 8;

/** Absolute contribution keeps a large loss eligible for the opening eight panels. */
export function visibleAssets(series: AssetSeries[], selected: string[] | null) {
  if (selected) {
    const available = [...new Set(selected)]
      .filter((asset) => series.some((s) => s.asset === asset))
      .slice(0, MAX_VISIBLE_ASSETS);
    if (available.length) return available;
  }
  return [...series]
    .sort(
      (a, b) =>
        Math.abs(b.realizedCents) - Math.abs(a.realizedCents) || a.asset.localeCompare(b.asset),
    )
    .slice(0, MAX_VISIBLE_ASSETS)
    .map((s) => s.asset);
}

export function recentAssetChange(values: number[]) {
  const recent = values.slice(-8);
  return {
    cents: (recent.at(-1) ?? 0) - (recent[0] ?? 0),
    // A round trip with a zero net change is not a flat trend.
    flat: recent.every((value) => value === recent[0]),
    days: Math.max(0, recent.length - 1),
  };
}

export function assetDomain(values: number[]) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  if (low === high) return { low: 0, high: 100 };
  const unit = 10 ** Math.floor(Math.log10((high - low) / 3));
  const step = [1, 2, 5, 10].find((size) => size * unit >= (high - low) / 3)! * unit;
  return { low: Math.floor(low / step) * step, high: Math.ceil(high / step) * step };
}
