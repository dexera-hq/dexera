/** How Intelligence words and charts funding. Presentation only. */
import {
  API_LIMITS,
  type FundingBrief,
  type FundingDivergence,
  type FundingHistory,
  type FundingStreak,
  type FundingSummary,
  type MarketFunding,
} from "@dexera/api-client";
import { formatSignedPercent, ordinal } from "@/lib/market-format";
import { HOUR_MS } from "@/lib/time";
import { percentileText } from "./context-model";
import type { Side } from "./labels";

/** The spans funding is summarized over, shortest first: a week, a month and its whole history. */
export const FUNDING_WINDOWS: readonly number[] = API_LIMITS.funding_windows_days;

/** The week's and the month's windows, the figures a market's funding is read by. */
export const [WEEK_DAYS, MONTH_DAYS] = API_LIMITS.funding_windows_days;

/** A summary's window over `days`, if its history holds one. */
export const windowOf = (summary: Pick<FundingSummary, "windows">, days: number) =>
  summary.windows.find((each) => each.days === days);

/** "+12.4% a year". */
export const aprText = (apr: number) => `${formatSignedPercent(apr)} a year`;

/** Who has been paying, and for how long: "Longs paid 3 days", "Shorts paid 5 hours". */
export function fundingStreakText(streak: FundingStreak) {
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
export const fundingPercentileText = (percentile: number, days: number) =>
  percentileText(percentile, `${days} days`);

/** A market's funding in a line, for its row in a market's detail. */
export const fundingDetail = (brief: FundingBrief) =>
  `${ordinal(brief.percentile)} percentile, ${fundingStreakText(brief.streak).toLowerCase()}`;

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

/** The two ends of the funding list. */
export const LONGS_PAY = "Longs pay most";
export const SHORTS_PAY = "Shorts pay most";

/** The markets where longs pay most and where shorts pay most, `each` of either, highest first. */
export function payingMost(markets: readonly MarketFunding[], each: number) {
  const byApr = [...markets].sort((a, b) => b.summary.latest_apr_pct - a.summary.latest_apr_pct);
  return {
    longs: byApr.filter((funding) => funding.summary.latest_apr_pct > 0).slice(0, each),
    shorts: byApr
      .filter((funding) => funding.summary.latest_apr_pct < 0)
      .reverse()
      .slice(0, each),
  };
}
