/** How Intelligence words and weighs a market's lean. Presentation only: Rust scores every
 *  factor, the page only orders, words and draws them. */
import {
  API_LIMITS,
  type FactorReason,
  type ImpactDirection,
  type OutlookFactor,
} from "@dexera/api-client";

/** The score, either way, at which the factors lean. */
export const LEAN_SCORE: number = API_LIMITS.outlook_lean_score;

/** The heaviest a single factor can be. */
export const MAX_WEIGHT: number = API_LIMITS.outlook_max_weight;

/** A market's lean in words. Facts about what the signals say, never advice. */
export const LEAN_LABELS = {
  up: "Leans up",
  down: "Leans down",
  mixed: "Mixed",
  unclear: "No lean",
} satisfies Record<ImpactDirection, string>;

const REASON_LABELS = {
  news_leaning: "Today's stories lean one way",
  news_split: "Today's stories pull both ways",
  crowded_long: "Speculators are crowded long",
  crowded_short: "Speculators are crowded short",
  speculators_buying: "Speculators added longs this week",
  speculators_selling: "Speculators added shorts this week",
  seasonally_strong: "The weeks ahead rose in most past years",
  seasonally_weak: "The weeks ahead fell in most past years",
  volatility_compressed: "Volatility is low for its year",
  volatility_elevated: "Volatility is high for its year",
  event_ahead: "A scheduled event is near",
  funding_crowded_long: "Longs pay more than usual",
  funding_crowded_short: "Shorts pay more than usual",
  price_up_funding_down: "Price rose while funding fell",
  price_down_funding_up: "Price fell while funding rose",
} satisfies Record<FactorReason, string>;

/** Why a factor says what it does, in a line. News names the way it leans. */
export function reasonLabel(factor: Pick<OutlookFactor, "reason" | "direction">) {
  if (factor.reason === "news_leaning")
    return factor.direction === "down" ? "Today's stories lean down" : "Today's stories lean up";
  return REASON_LABELS[factor.reason];
}

/** "+2", "-1", "0". */
export const signedWeight = (weight: number) => (weight > 0 ? `+${weight}` : String(weight));

/** How sure a lean is, from its share of the most it can say: bars lit out of three, and a word
 *  that reads them out. */
const CONVICTION = [
  { from: 2 / 3, bars: 3, word: "Firm" },
  { from: 1 / 3, bars: 2, word: "Moderate" },
  { from: Number.MIN_VALUE, bars: 1, word: "Weak" },
] as const;

/** The most bars conviction lights. */
export const CONVICTION_BARS = CONVICTION[0].bars;

export function convictionOf(confidence: number, max: number) {
  const share = confidence / Math.max(1, max);
  return CONVICTION.find((step) => share >= step.from) ?? { bars: 0, word: "None" };
}

/** Strongest first, then by source so the order holds from one read to the next. */
const byWeight = (a: OutlookFactor, b: OutlookFactor) =>
  Math.abs(b.weight) - Math.abs(a.weight) || a.kind.localeCompare(b.kind);

/** The factors pulling up, those pulling down and those that only shape how sure the lean is,
 *  each strongest first, with what each side adds up to. */
export function sidesOf(factors: readonly OutlookFactor[]) {
  const sorted = [...factors].sort(byWeight);
  const up = sorted.filter((factor) => factor.weight > 0);
  const down = sorted.filter((factor) => factor.weight < 0);
  return {
    up,
    down,
    shaping: sorted.filter((factor) => factor.weight === 0),
    upTotal: up.reduce((sum, factor) => sum + factor.weight, 0),
    downTotal: -down.reduce((sum, factor) => sum + factor.weight, 0),
  };
}
