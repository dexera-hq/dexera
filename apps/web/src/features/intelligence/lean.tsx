"use client";

import type { MarketOutlook, OutlookFactor } from "@dexera/api-client";
import { HoverCard } from "@/components/arc/hover-card/hover-card";
import { Icon } from "@/components/icon/icon";
import { clamp } from "@/lib/scale";
import { DIRECTION_ICONS } from "./direction";
import styles from "./lean.module.css";
import {
  CONVICTION_BARS,
  convictionOf,
  LEAN_LABELS,
  LEAN_SCORE,
  MAX_WEIGHT,
  reasonLabel,
  sidesOf,
  signedWeight,
} from "./lean-model";

/** The factors as a tug of war: those pulling down on the left, those pulling up on the right,
 *  each a block as wide as its weight, marks where a lean begins and a knot where the score lands. */
function TugOfWar({
  sides: { up, down, upTotal, downTotal },
  score,
}: {
  sides: ReturnType<typeof sidesOf>;
  score: number;
}) {
  // Half the rope holds the stronger side, with room past where a lean begins.
  const half = Math.max(upTotal, downTotal, LEAN_SCORE + 1);
  const share = (weight: number) => `${(Math.abs(weight) / half) * 100}%`;
  const knot = 50 + (clamp(score, -half, half) / half) * 50;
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
        {[-LEAN_SCORE, LEAN_SCORE].map((at) => (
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
      aria-label={factor.weight === 0 ? "No weight" : signedWeight(factor.weight)}
    >
      {Array.from({ length: MAX_WEIGHT }, (_, tick) => (
        <span key={tick} data-on={tick < on || undefined} />
      ))}
    </span>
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
  const sides = sidesOf(outlook.factors);
  const { up, down, shaping } = sides;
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
        <span className={styles.score} aria-label={`Score ${signedWeight(outlook.score)}`}>
          {signedWeight(outlook.score)}
        </span>
      </div>
      {outlook.factors.length === 0 ? (
        <p className={styles.none}>No signal says much about this market today.</p>
      ) : (
        <>
          {up.length + down.length > 0 ? <TugOfWar sides={sides} score={outlook.score} /> : null}
          <ul className={styles.factors} aria-label="Factors">
            {[...up, ...down, ...shaping].map((factor) => (
              <li
                key={factor.reason}
                className={styles.factor}
                data-weightless={factor.weight === 0 || undefined}
              >
                <span className={styles.reason}>{reasonLabel(factor)}</span>
                <Ticks factor={factor} />
              </li>
            ))}
          </ul>
        </>
      )}
      <div className={styles.conviction}>
        <span>Conviction</span>
        <Conviction confidence={outlook.confidence} max={maxConfidence} />
      </div>
    </div>
  );
}

/** How sure a lean is, as bars out of three in the color of the way it leans, read out in a word
 *  and the figure behind it. */
export function Conviction({
  confidence,
  max,
  className,
}: {
  confidence: number;
  max: number;
  className?: string;
}) {
  const { bars, word } = convictionOf(confidence, max);
  return (
    <span
      className={className ? `${styles.bars} ${className}` : styles.bars}
      role="img"
      aria-label={`Conviction ${word.toLowerCase()}, ${confidence} of ${max}`}
    >
      {Array.from({ length: CONVICTION_BARS }, (_, bar) => (
        <span key={bar} data-on={bar < bars || undefined} />
      ))}
    </span>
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
        aria-label={`${symbol} ${LEAN_LABELS[outlook.lean].toLowerCase()}, score ${signedWeight(outlook.score)}. Show why.`}
      >
        <Icon icon={DIRECTION_ICONS[outlook.lean]} size={12} aria-hidden="true" />
        {LEAN_LABELS[outlook.lean]}
      </button>
    </HoverCard>
  );
}
