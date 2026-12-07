"use client";

import type { MarketImpact, NewsArticle } from "@dexera/api-client";
import { ArrowUpRight01Icon, ChartCandlestickIcon } from "@hugeicons/core-free-icons";
import Link from "next/link";
import { Icon } from "@/components/icon/icon";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { ROUTES } from "@/lib/routes";
import { formatMoment } from "@/lib/time";
import { Direction } from "./direction";
import styles from "./intelligence.module.css";
import {
  CATEGORY_LABELS,
  CHANNEL_LABELS,
  HORIZON_LABELS,
  STRENGTH_LABELS,
  symbolOf,
} from "./labels";

const terminalHref = (impact: MarketImpact) =>
  `${ROUTES.terminal}?instrument=${encodeURIComponent(impact.instrument)}` as const;

/** One story: its headline, which links to it, Dexera's reading and the markets it may move. */
export function ArticleDetail({ article }: { article: NewsArticle }) {
  return (
    <article className={styles.detail} aria-labelledby={`story-${article.id}`}>
      <header className={styles.detailHead}>
        <p className={styles.detailMeta}>
          <time dateTime={new Date(article.published_at_ms).toISOString()}>
            {formatMoment(article.published_at_ms)}
          </time>
          {article.section ? <span>{article.section}</span> : null}
        </p>
        <h2 id={`story-${article.id}`} className={styles.detailTitle}>
          <a href={article.url} target="_blank" rel="noopener noreferrer">
            {article.headline}
            <Icon
              icon={ArrowUpRight01Icon}
              size={16}
              className={styles.detailTitleIcon}
              aria-hidden="true"
            />
          </a>
        </h2>
        <ul className={styles.chips} aria-label="Topics">
          {article.categories.map((category) => (
            <li key={category} className={styles.chip}>
              {CATEGORY_LABELS[category]}
            </li>
          ))}
        </ul>
      </header>

      <section className={styles.detailSection} aria-labelledby={`reading-${article.id}`}>
        <h3 id={`reading-${article.id}`} className={styles.detailLabel}>
          Dexera's reading
        </h3>
        <p className={styles.summary}>{article.summary}</p>
      </section>

      <section className={styles.detailSection} aria-labelledby={`impact-${article.id}`}>
        <h3 id={`impact-${article.id}`} className={styles.detailLabel}>
          Markets it may move
        </h3>
        {article.impacts.length === 0 ? (
          <p className={styles.quiet}>It names no market Dexera follows.</p>
        ) : (
          <ul className={styles.impacts}>
            {article.impacts.map((impact) => (
              <li key={impact.instrument} className={styles.impact}>
                <span className={styles.impactMarket}>
                  <MarketLogo market={impact.instrument} size={20} />
                  <span className={styles.impactSymbol}>{symbolOf(impact.instrument)}</span>
                </span>
                <Direction direction={impact.direction} />
                <span className={styles.impactFacts}>
                  <span>{STRENGTH_LABELS[impact.strength]} strength</span>
                  <span>{HORIZON_LABELS[impact.horizon]}</span>
                  <span>{CHANNEL_LABELS[impact.channel]}</span>
                </span>
                <span className={styles.confidence} title={`Confidence ${impact.confidence}%`}>
                  <span className={styles.confidenceTrack} aria-hidden="true">
                    <span
                      className={styles.confidenceFill}
                      style={{ inlineSize: `${impact.confidence}%` }}
                    />
                  </span>
                  <span className={styles.confidenceValue}>{impact.confidence}%</span>
                </span>
                <Link
                  className={styles.terminalLink}
                  href={terminalHref(impact)}
                  aria-label={`Open ${symbolOf(impact.instrument)} in the terminal`}
                >
                  <Icon icon={ChartCandlestickIcon} size={14} aria-hidden="true" />
                  Chart
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}
