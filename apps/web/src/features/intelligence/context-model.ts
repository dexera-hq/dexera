/** The figures the context tabs derive from what the API sends. Presentation only: Rust computes
 *  every statistic, the page only picks and words them. */
import { API_LIMITS, type MarketStats, type PeriodStat } from "@dexera/api-client";
import { DAY_MS } from "@/lib/time";

/** At or beyond this percentile, either way, speculators are crowded. */
export const CROWDED = API_LIMITS.positioning_crowded_percentile;

/** Statistics older than this were missed by their runs: the page says so. */
export const STATS_STALE_MS = 3 * DAY_MS;

/** "Up in 6 of 9 years". */
export function yearsUp(stat: Pick<PeriodStat, "hit_rate" | "samples">, unit = "years") {
  const up = Math.round((stat.hit_rate / 100) * stat.samples);
  return `Up in ${up} of ${stat.samples} ${unit}`;
}

/** The typical year's path up to the week shown, against this year's: where this year runs ahead
 *  of it or behind. */
export function typicalAt(stats: MarketStats, week: number): number | undefined {
  return stats.curve.find((point) => point.week === week)?.mean_pct;
}

/** The busiest and calmest UTC hours by the size of their average move. */
export function hourExtremes(stats: MarketStats) {
  const ranked = stats.hours
    .map((hour, index) => ({ ...hour, index }))
    .filter((hour) => hour.samples > 0)
    .sort((a, b) => b.mean_abs_pct - a.mean_abs_pct);
  return { busiest: ranked[0], calmest: ranked[ranked.length - 1] };
}
