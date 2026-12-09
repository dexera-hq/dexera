"use client";

import type {
  FactorKind,
  FactorReason,
  ImpactDirection,
  MarketOutlook,
  OutlookFactor,
} from "@dexera/api-client";
import { HoverCard } from "@/components/arc/hover-card/hover-card";
import { Icon } from "@/components/icon/icon";
import { DIRECTION_ICONS } from "./direction";
import styles from "./lean.module.css";

/** A market's lean in words. Facts about what the signals say, never advice. */
export const LEAN_LABELS = {
  up: "Leans up",
  down: "Leans down",
  mixed: "Mixed",
  unclear: "No lean",
} satisfies Record<ImpactDirection, string>;

export const KIND_LABELS = {
  news: "News",
  positioning: "Positioning",
  seasonality: "Season",
  volatility: "Volatility",
  catalyst: "Calendar",
  funding: "Funding",
} satisfies Record<FactorKind, string>;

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
  funding_falling_price_rising: "Price rose while funding fell",
  funding_rising_price_falling: "Price fell while funding rose",
} satisfies Record<FactorReason, string>;

/** Why a factor says what it does, in a line. News names the way it leans. */
export function reasonLabel(factor: OutlookFactor) {
  if (factor.reason === "news_leaning")
    return factor.direction === "down" ? "Today's stories lean down" : "Today's stories lean up";
  return REASON_LABELS[factor.reason];
}

/** "+2", "-1", "0". */
const signed = (weight: number) => (weight > 0 ? `+${weight}` : String(weight));

/** How sure the outlook is, in a word, from its share of the most it can say. */
export function confidenceWord(confidence: number, max: number) {
  const share = confidence / Math.max(1, max);
  if (share >= 2 / 3) return "Firm";
  if (share >= 1 / 3) return "Moderate";
  if (share > 0) return "Weak";
  return "No conviction";
}

/** Each factor behind a lean, with what it adds, and the total. Read only. */
export function FactorBreakdown({
  outlook,
  maxConfidence,
}: {
  outlook: MarketOutlook;
  maxConfidence: number;
}) {
  // Those that lean first, the strongest first, then those that say how much.
  const factors = [...outlook.factors].sort(
    (a, b) => Math.abs(b.weight) - Math.abs(a.weight) || a.kind.localeCompare(b.kind),
  );
  return (
    <div className={styles.breakdown} data-testid="factor-breakdown">
      {factors.length === 0 ? (
        <p className={styles.none}>No signal says much about this market today.</p>
      ) : (
        <ul className={styles.factors} aria-label="Factors">
          {factors.map((factor) => (
            <li key={factor.reason} className={styles.factor}>
              <span className={styles.kind}>{KIND_LABELS[factor.kind]}</span>
              <span className={styles.reason}>{reasonLabel(factor)}</span>
              <span
                className={styles.weight}
                data-direction={factor.weight === 0 ? undefined : factor.direction}
                role="img"
                aria-label={
                  factor.weight === 0
                    ? "No weight"
                    : `${signed(factor.weight)} ${factor.weight > 0 ? "up" : "down"}`
                }
              >
                {signed(factor.weight)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <dl className={styles.totals}>
        <div>
          <dt>Score</dt>
          <dd data-direction={outlook.lean}>{signed(outlook.score)}</dd>
        </div>
        <div>
          <dt>Confidence</dt>
          <dd>
            {confidenceWord(outlook.confidence, maxConfidence)}, {outlook.confidence} of{" "}
            {maxConfidence}
          </dd>
        </div>
      </dl>
      <p className={styles.rule}>A score of +2 or more leans up, -2 or less leans down.</p>
    </div>
  );
}

/** A market's lean as a small chip. Hovering, focusing or tapping it shows the factors. */
export function LeanChip({
  outlook,
  maxConfidence,
  symbol,
}: {
  outlook: MarketOutlook;
  maxConfidence: number;
  symbol: string;
}) {
  return (
    <HoverCard
      side="top"
      align="end"
      openDelay={250}
      className={styles.card}
      content={
        <div className={styles.cardBody}>
          <span className={styles.cardTitle} data-direction={outlook.lean}>
            <Icon icon={DIRECTION_ICONS[outlook.lean]} size={14} aria-hidden="true" />
            {symbol} {LEAN_LABELS[outlook.lean].toLowerCase()}
          </span>
          <FactorBreakdown outlook={outlook} maxConfidence={maxConfidence} />
        </div>
      }
    >
      <button
        type="button"
        className={styles.chip}
        data-direction={outlook.lean}
        aria-label={`${symbol} ${LEAN_LABELS[outlook.lean].toLowerCase()}, score ${signed(outlook.score)}. Show the factors.`}
      >
        <Icon icon={DIRECTION_ICONS[outlook.lean]} size={12} aria-hidden="true" />
        {LEAN_LABELS[outlook.lean]}
      </button>
    </HoverCard>
  );
}
