/** The figures the context tabs derive from what the API sends. Presentation only: Rust computes
 *  every statistic, the page only picks and words them. */
import {
  API_LIMITS,
  type InstrumentId,
  type MarketStats,
  type OutlookOverview,
  type PeriodStat,
  type PositioningOverview,
} from "@dexera/api-client";
import { ordinal } from "@/lib/market-format";
import type { Side } from "./labels";

/** At or beyond this percentile, either way, speculators are crowded. */
export const CROWDED = API_LIMITS.positioning_crowded_percentile;

/** The side a percentile is crowded on, if it is at either end. */
export const crowdedSide = (percentile: number): Side | undefined =>
  percentile >= CROWDED ? "up" : percentile <= 100 - CROWDED ? "down" : undefined;

/** The weeks positioning is weighed against once its history is full. */
const HISTORY_WEEKS: number = API_LIMITS.positioning_history_weeks;

/** What positioning is weighed against: "3 years" once the history is full, its weeks before. */
export const historyText = (weeks = HISTORY_WEEKS) =>
  weeks >= HISTORY_WEEKS ? `${Math.round(HISTORY_WEEKS / 52)} years` : `${weeks} weeks`;

/** "82nd percentile of 3 years", "92nd percentile of 90 days". */
export const percentileText = (percentile: number, span: string) =>
  `${ordinal(percentile)} percentile of ${span}`;

/** "Rising 3 weeks", "Falling 1 week", "Flat", from a signed run of weeks. */
export function weekStreakText(streak: number) {
  if (streak === 0) return "Flat";
  const weeks = Math.abs(streak);
  return `${streak > 0 ? "Rising" : "Falling"} ${weeks} ${weeks === 1 ? "week" : "weeks"}`;
}

/** "Up in 6 of 9 years", from the exact count the API sends. */
export function yearsUp(stat: Pick<PeriodStat, "ups" | "samples">, unit = "years") {
  return `Up in ${stat.ups} of ${stat.samples} ${unit}`;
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

/** Each tracked market's outlook, by market. */
export const outlookByMarket = (overview: OutlookOverview | null) =>
  new Map(overview?.markets.map((outlook) => [outlook.instrument, outlook]) ?? []);

/** The futures a tracked market stands for, if any. */
export const positioningOf = (overview: PositioningOverview, market: InstrumentId | null) =>
  market ? overview.markets.find((summary) => summary.instrument === market) : undefined;

/** Futures from the most crowded to the least, either way. */
export const byCrowding = (overview: PositioningOverview) =>
  [...overview.markets].sort((a, b) => Math.abs(b.percentile - 50) - Math.abs(a.percentile - 50));
