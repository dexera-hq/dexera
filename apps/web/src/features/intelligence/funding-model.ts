/** How Intelligence words and charts funding. Presentation only. */
import type {
  FundingBrief,
  FundingDivergence,
  FundingHistory,
  FundingStreak,
} from "@dexera/api-client";
import { ordinal } from "@/lib/market-format";
import { HOUR_MS } from "@/lib/time";
import type { Side } from "./labels";

/** Who has been paying, and for how long: "Longs paid 3 days", "Shorts paid 5 hours". */
export function streakText(streak: FundingStreak) {
  if (streak.side === "flat" || streak.hours === 0) return "Nobody paid";
  const payer = streak.side === "positive" ? "Longs" : "Shorts";
  const days = Math.floor(streak.hours / 24);
  const span =
    days >= 2 ? `${days} days` : `${streak.hours} ${streak.hours === 1 ? "hour" : "hours"}`;
  return `${payer} paid ${span}`;
}

/** The side that pays, which is the side the crowd leans to. */
export const STREAK_SIDE = {
  positive: "up",
  negative: "down",
  flat: undefined,
} satisfies Record<FundingStreak["side"], Side | undefined>;

export const DIVERGENCE_LABELS = {
  none: "In step with price",
  price_up_funding_down: "Price up, funding down",
  price_down_funding_up: "Price down, funding up",
} satisfies Record<FundingDivergence, string>;

/** Which way a divergence has tended to resolve. */
export const DIVERGENCE_SIDE = {
  none: undefined,
  price_up_funding_down: "up",
  price_down_funding_up: "down",
} satisfies Record<FundingDivergence, Side | undefined>;

/** "92nd percentile of 90 days". */
export const percentileText = (percentile: number, days = 90) =>
  `${ordinal(percentile)} percentile of ${days} days`;

/** A market's funding in a line, for its row in a market's detail. */
export const fundingDetail = (brief: FundingBrief) =>
  `${ordinal(brief.percentile)} percentile, ${streakText(brief.streak).toLowerCase()}`;

/** Means of `hours` consecutive hours over the last `days`, skipping hours without a rate. */
export function bucketRates(
  history: Pick<FundingHistory, "apr_pct" | "start_ms" | "step_ms">,
  days: number,
  hours: number,
) {
  const size = history.apr_pct.length;
  const step = Math.max(1, history.step_ms);
  const span = Math.min(size, Math.round((days * 24 * HOUR_MS) / step));
  // Buckets end at the latest hour, so the newest is whole.
  const first = size - span;
  const points: { at: number; value: number }[] = [];
  for (let end = size; end > first; end -= hours) {
    const start = Math.max(first, end - hours);
    let sum = 0;
    let count = 0;
    for (let index = start; index < end; index++) {
      const value = history.apr_pct[index];
      if (value == null) continue;
      sum += value;
      count++;
    }
    if (count) points.push({ at: history.start_ms + start * step, value: sum / count });
  }
  return points.reverse();
}
