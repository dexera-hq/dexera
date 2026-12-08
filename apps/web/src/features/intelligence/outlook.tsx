"use client";

import type { MarketOutlook, OutlookOverview } from "@dexera/api-client";
import { relativeTime } from "@/lib/time";
import styles from "./context.module.css";
import {
  CROWDING_LABELS,
  CROWDING_SIDE,
  EVENT_LABELS,
  factorText,
  MONTH_NAMES,
  ordinal,
  REGIME_LABELS,
  signedPct,
  signOf,
} from "./context-labels";
import { Direction } from "./direction";

/** How sure the outlook is, in a word, from its share of the most it can say. */
const confidenceWord = (share: number) =>
  share >= 2 / 3 ? "Firm" : share >= 1 / 3 ? "Moderate" : share > 0 ? "Weak" : "None";

/** How many factors a card lists. */
const SHOWN_FACTORS = 3;

/** A market's outlook under its news on a Markets card: which way the sources lean together,
 *  what each says and the next event. Spans only, since the card may be a button. */
export function OutlookStrip({
  outlook,
  maxConfidence,
  now,
}: {
  outlook: MarketOutlook;
  maxConfidence: number;
  now: number;
}) {
  const { positioning, seasonality, volatility } = outlook;
  const factors = outlook.factors
    .filter((factor) => factor.kind !== "news")
    .slice(0, SHOWN_FACTORS);
  return (
    <span className={styles.outlook} data-outlook="">
      <span className={styles.outlookHead}>
        <span className={styles.outlookTitle}>Outlook</span>
        <Direction direction={outlook.lean} />
        <span className={styles.confidenceText} aria-hidden="true">
          {confidenceWord(outlook.confidence / Math.max(1, maxConfidence))}
        </span>
        <span
          className={styles.confidence}
          role="img"
          aria-label={`Confidence ${outlook.confidence} of ${maxConfidence}`}
        >
          <span style={{ width: `${(outlook.confidence / Math.max(1, maxConfidence)) * 100}%` }} />
        </span>
      </span>
      <span className={styles.facts}>
        <span className={styles.fact}>
          <span className={styles.factLabel}>Positioning</span>
          {positioning ? (
            <span data-direction={CROWDING_SIDE[positioning.crowding]}>
              {CROWDING_LABELS[positioning.crowding]}
              <span className={styles.factNote}> {ordinal(positioning.percentile)} pct</span>
            </span>
          ) : (
            <span className={styles.factNote}>Not followed</span>
          )}
        </span>
        <span className={styles.fact}>
          <span className={styles.factLabel}>
            {seasonality ? `${MONTH_NAMES[seasonality.month - 1]} usually` : "Season"}
          </span>
          {seasonality && seasonality.month_samples > 0 ? (
            <span data-direction={signOf(seasonality.month_mean_pct)}>
              {signedPct(seasonality.month_mean_pct)}
              <span className={styles.factNote}> {seasonality.month_hit_rate}% up</span>
            </span>
          ) : (
            <span className={styles.factNote}>Too little history</span>
          )}
        </span>
        <span className={styles.fact}>
          <span className={styles.factLabel}>Volatility</span>
          {volatility ? (
            <span>
              {REGIME_LABELS[volatility.regime]}
              <span className={styles.factNote}> {volatility.d30_pct.toFixed(0)}%</span>
            </span>
          ) : (
            <span className={styles.factNote}>Not worked out</span>
          )}
        </span>
      </span>
      {factors.length ? (
        <span className={styles.factors}>
          {factors.map((factor) => (
            <span key={factor.reason} className={styles.factor} data-direction={factor.direction}>
              {factorText(factor)}
            </span>
          ))}
        </span>
      ) : null}
      {outlook.next_event ? (
        <span className={styles.outlookEvent}>
          {EVENT_LABELS[outlook.next_event.kind]} {relativeTime(outlook.next_event.at_ms, now)}
        </span>
      ) : null}
    </span>
  );
}

/** Each tracked market's outlook, by market. */
export const outlookByMarket = (overview: OutlookOverview | null) =>
  new Map(overview?.markets.map((outlook) => [outlook.instrument, outlook]) ?? []);
