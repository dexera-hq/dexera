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

/** How sure the outlook is, as pips out of three and a word. */
export function confidenceOf(confidence: number, max: number) {
  const word = confidenceWord(confidence, max);
  const pips = ({ Firm: 3, Moderate: 2, Weak: 1 } as Record<string, number>)[word] ?? 0;
  return { pips, word };
}

/** The score at which the factors lean one way. */
const LEAN_AT = 2;

/** The strongest a single factor can be. */
const MAX_WEIGHT = 3;

/** Strongest first, then by source so the order holds from one read to the next. */
const byWeight = (a: OutlookFactor, b: OutlookFactor) =>
  Math.abs(b.weight) - Math.abs(a.weight) || a.kind.localeCompare(b.kind);

/** The factors as a tug of war: those pulling down on the left, those pulling up on the right,
 *  each a block as wide as its weight, marks where a lean begins and a knot where the score lands. */
function TugOfWar({
  up,
  down,
  score,
}: {
  up: OutlookFactor[];
  down: OutlookFactor[];
  score: number;
}) {
  const upTotal = up.reduce((sum, factor) => sum + factor.weight, 0);
  const downTotal = -down.reduce((sum, factor) => sum + factor.weight, 0);
  // Half the rope holds the stronger side, with room past where a lean begins.
  const half = Math.max(upTotal, downTotal, LEAN_AT + 1);
  const share = (weight: number) => `${(Math.abs(weight) / half) * 100}%`;
  const knot = 50 + (Math.max(-half, Math.min(half, score)) / half) * 50;
  return (
    <div
      className={styles.tug}
      role="img"
      aria-label={`${upTotal} pulling up against ${downTotal} pulling down`}
    >
      <div className={styles.rope}>
        <span className={styles.side} data-side="down">
          {down.map((factor) => (
            <span
              key={factor.reason}
              data-direction="down"
              style={{ width: share(factor.weight) }}
            />
          ))}
        </span>
        <span className={styles.side} data-side="up">
          {up.map((factor) => (
            <span key={factor.reason} data-direction="up" style={{ width: share(factor.weight) }} />
          ))}
        </span>
        <span className={styles.middle} />
        {[-LEAN_AT, LEAN_AT].map((at) => (
          <span
            key={at}
            className={styles.threshold}
            style={{ left: `${50 + (at / half) * 50}%` }}
          />
        ))}
        <span
          className={styles.knot}
          data-direction={score > 0 ? "up" : score < 0 ? "down" : undefined}
          style={{ left: `clamp(7px, ${knot}%, calc(100% - 7px))` }}
        />
      </div>
      <span className={styles.ends} aria-hidden="true">
        <span data-direction={downTotal ? "down" : undefined}>Down {downTotal}</span>
        <span data-direction={upTotal ? "up" : undefined}>Up {upTotal}</span>
      </span>
    </div>
  );
}

/** A factor's weight as ticks out of three, in the color of the way it pulls. */
function Ticks({ factor }: { factor: OutlookFactor }) {
  const on = Math.abs(factor.weight);
  return (
    <span
      className={styles.ticks}
      data-direction={factor.weight === 0 ? undefined : factor.direction}
      role="img"
      aria-label={factor.weight === 0 ? "No weight" : `${signed(factor.weight)}`}
    >
      {Array.from({ length: MAX_WEIGHT }, (_, tick) => (
        <span key={tick} data-on={tick < on || undefined} />
      ))}
    </span>
  );
}

/** One group of factors under a heading, or nothing when it is empty. */
function FactorGroup({ title, factors }: { title: string; factors: OutlookFactor[] }) {
  if (factors.length === 0) return null;
  return (
    <section className={styles.group} aria-label={title}>
      <h3 className={styles.groupTitle}>{title}</h3>
      <ul className={styles.factors}>
        {factors.map((factor) => (
          <li key={factor.reason} className={styles.factor}>
            <span className={styles.reason}>{reasonLabel(factor)}</span>
            <span className={styles.kind}>{KIND_LABELS[factor.kind]}</span>
            <Ticks factor={factor} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Why a market leans the way it does: its score, the factors pulling each way, those that only
 *  shape how sure it is, and that sureness as pips. Read only. */
export function LeanCard({
  outlook,
  maxConfidence,
  symbol,
}: {
  outlook: MarketOutlook;
  maxConfidence: number;
  symbol: string;
}) {
  const sorted = [...outlook.factors].sort(byWeight);
  const up = sorted.filter((factor) => factor.weight > 0);
  const down = sorted.filter((factor) => factor.weight < 0);
  const shaping = sorted.filter((factor) => factor.weight === 0);
  const confidence = confidenceOf(outlook.confidence, maxConfidence);
  return (
    <div className={styles.lean} data-direction={outlook.lean} data-testid="lean-card">
      <div className={styles.head}>
        <span className={styles.mark}>
          <Icon icon={DIRECTION_ICONS[outlook.lean]} size={16} aria-hidden="true" />
        </span>
        <span className={styles.headText}>
          <span className={styles.symbol}>{symbol}</span>
          <span className={styles.word}>{LEAN_LABELS[outlook.lean]}</span>
        </span>
        <span className={styles.score} aria-label={`Score ${signed(outlook.score)}`}>
          {signed(outlook.score)}
        </span>
      </div>
      {outlook.factors.length === 0 ? (
        <p className={styles.none}>No signal says much about this market today.</p>
      ) : (
        <>
          {up.length + down.length > 0 ? (
            <TugOfWar up={up} down={down} score={outlook.score} />
          ) : null}
          <FactorGroup title="Pulling up" factors={up} />
          <FactorGroup title="Pulling down" factors={down} />
          <FactorGroup title="Shaping conviction" factors={shaping} />
        </>
      )}
      <div
        className={styles.conviction}
        role="img"
        aria-label={`Conviction ${confidence.word.toLowerCase()}, ${outlook.confidence} of ${maxConfidence}`}
      >
        <span>Conviction</span>
        <span className={styles.convictionValue} aria-hidden="true">
          <span className={styles.pips}>
            {[1, 2, 3].map((pip) => (
              <span key={pip} data-on={pip <= confidence.pips || undefined} />
            ))}
          </span>
          {confidence.word}
        </span>
      </div>
    </div>
  );
}

/** A market's lean as a small chip. Hovering, focusing or tapping it shows why. */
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
      align="start"
      openDelay={250}
      className={styles.card}
      content={<LeanCard outlook={outlook} maxConfidence={maxConfidence} symbol={symbol} />}
    >
      <button
        type="button"
        className={styles.chip}
        data-direction={outlook.lean}
        aria-label={`${symbol} ${LEAN_LABELS[outlook.lean].toLowerCase()}, score ${signed(outlook.score)}. Show why.`}
      >
        <Icon icon={DIRECTION_ICONS[outlook.lean]} size={12} aria-hidden="true" />
        {LEAN_LABELS[outlook.lean]}
      </button>
    </HoverCard>
  );
}
