"use client";

import type { MarketImpact, NewsArticle } from "@dexera/api-client";
import { API_LIMITS } from "@dexera/api-client";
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
  STORED_LABELS,
  STRENGTH_LABELS,
  symbolOf,
} from "./labels";

/** Where a story came from, by host, for the link's label. */
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "the source";
  }
};

const terminalHref = (impact: MarketImpact) =>
  `${ROUTES.terminal}?instrument=${encodeURIComponent(impact.instrument)}` as const;

/** One story: its headline, Dexera's reading, the markets it may touch and how it was read. */
export function ArticleDetail({ article }: { article: NewsArticle }) {
  const host = hostOf(article.url);
  return (
    <article className={styles.detail} aria-labelledby={`story-${article.id}`}>
      <header className={styles.detailHead}>
        <p className={styles.detailMeta}>
          <time dateTime={new Date(article.published_at_ms).toISOString()}>
            {formatMoment(article.published_at_ms)}
          </time>
          {article.section ? <span>{article.section}</span> : null}
          {article.author ? <span>{article.author}</span> : null}
        </p>
        <h2 id={`story-${article.id}`} className={styles.detailTitle}>
          {article.headline}
        </h2>
        <ul className={styles.chips} aria-label="Topics">
          {article.categories.map((category) => (
            <li key={category} className={styles.chip}>
              {CATEGORY_LABELS[category]}
            </li>
          ))}
        </ul>
        <a
          className={styles.sourceLink}
          href={article.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Read the story on {host}
          <Icon icon={ArrowUpRight01Icon} size={14} aria-hidden="true" />
        </a>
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
                <span
                  className={styles.confidence}
                  title={`Confidence ${impact.confidence} of at most ${API_LIMITS.news_max_confidence}`}
                >
                  <span className={styles.confidenceTrack} aria-hidden="true">
                    <span
                      className={styles.confidenceFill}
                      style={{ inlineSize: `${impact.confidence}%` }}
                    />
                  </span>
                  <span className={styles.confidenceValue}>{impact.confidence}%</span>
                </span>
                {impact.evidence.length > 0 ? (
                  <span className={styles.evidence}>
                    From{" "}
                    {impact.evidence.map((evidence, index) => (
                      <span key={`${evidence.term}-${evidence.place}`}>
                        {index > 0 ? ", " : ""}
                        <q>{evidence.term}</q>
                        {evidence.place === "headline" ? " in the headline" : ""}
                      </span>
                    ))}
                  </span>
                ) : null}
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
        <p className={styles.notice}>
          A reading of the story's words, capped at {API_LIMITS.news_max_confidence}% confidence. It
          is context, not a trading signal, and nothing in Dexera trades on it.
        </p>
      </section>

      <section className={styles.detailSection} aria-labelledby={`provenance-${article.id}`}>
        <h3 id={`provenance-${article.id}`} className={styles.detailLabel}>
          How it was read
        </h3>
        <dl className={styles.provenance}>
          <dt>Source</dt>
          <dd>{host}</dd>
          <dt>Kept from it</dt>
          <dd>{article.provenance.stored.map((field) => STORED_LABELS[field]).join(", ")}</dd>
          <dt>Topics</dt>
          <dd>{article.provenance.classifier}</dd>
          <dt>Impact</dt>
          <dd>{article.provenance.impact_model}</dd>
          <dt>Wording</dt>
          <dd>{article.provenance.rewriter}</dd>
          <dt>Read at</dt>
          <dd>{formatMoment(article.ingested_at_ms)}</dd>
        </dl>
      </section>
    </article>
  );
}
