"use client";

import type { NewsSources } from "@dexera/api-client";
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { Badge } from "@/components/arc/badge/badge";
import { Icon } from "@/components/icon/icon";
import { relativeTime } from "@/lib/time";
import styles from "./intelligence.module.css";
import { KIND_LABELS, PLANNED_SOURCES, STATUS_LABELS, STORED_LABELS } from "./labels";

/** Where Intelligence reads from, what it may keep, and how its latest read went. */
export function Sources({ sources, now }: { sources: NewsSources; now: number }) {
  return (
    <div className={styles.sources}>
      {sources.sources.length === 0 ? (
        <p className={styles.quiet}>No news source is configured.</p>
      ) : null}
      {sources.sources.map((source) => {
        const status = STATUS_LABELS[source.status];
        return (
          <section
            key={source.id}
            className={styles.source}
            aria-labelledby={`source-${source.id}`}
          >
            <header className={styles.sourceHead}>
              <h3 id={`source-${source.id}`} className={styles.sourceName}>
                {source.name}
              </h3>
              <Badge tone={status.tone} size="sm">
                {status.label}
              </Badge>
            </header>
            <dl className={styles.facts}>
              <div>
                <dt>Kind</dt>
                <dd>{KIND_LABELS[source.kind]}</dd>
              </div>
              <div>
                <dt>Read every</dt>
                <dd>{Math.round(source.cadence_seconds / 60)} minutes</dd>
              </div>
              <div>
                <dt>Last read</dt>
                <dd>{source.checked_at_ms ? relativeTime(source.checked_at_ms, now) : "Never"}</dd>
              </div>
              <div>
                <dt>Last new story</dt>
                <dd>
                  {source.changed_at_ms ? relativeTime(source.changed_at_ms, now) : "None yet"}
                </dd>
              </div>
              <div>
                <dt>Stories today</dt>
                <dd>{source.articles_day}</dd>
              </div>
              <div>
                <dt>Failed reads in a row</dt>
                <dd>{source.failures}</dd>
              </div>
            </dl>
            <div className={styles.licence}>
              <h4 className={styles.detailLabel}>What Dexera keeps</h4>
              <p>
                {source.licence.stored.map((field) => STORED_LABELS[field]).join(", ")}.{" "}
                {source.licence.rewriting
                  ? "Its text may be rewritten."
                  : "Its text is never stored or rewritten."}
              </p>
              <p className={styles.quiet}>{source.licence.note}</p>
              <p className={styles.links}>
                <a href={source.home_url} target="_blank" rel="noopener noreferrer">
                  Visit {source.name}
                  <Icon icon={ArrowUpRight01Icon} size={14} aria-hidden="true" />
                </a>
                <a href={source.licence.terms_url} target="_blank" rel="noopener noreferrer">
                  Terms of use
                  <Icon icon={ArrowUpRight01Icon} size={14} aria-hidden="true" />
                </a>
              </p>
            </div>
          </section>
        );
      })}
      <section className={styles.planned} aria-labelledby="planned-sources">
        <h3 id="planned-sources" className={styles.sourceName}>
          Planned
        </h3>
        <p className={styles.quiet}>
          Evidence that explains markets beyond the news. Not read yet.
        </p>
        <ul className={styles.plannedList}>
          {PLANNED_SOURCES.map((source) => (
            <li key={source.name}>
              <span className={styles.plannedName}>{source.name}</span>
              <span className={styles.quiet}>{source.detail}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
