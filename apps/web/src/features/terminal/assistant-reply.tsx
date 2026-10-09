"use client";

import type { Citation, EvidenceKind } from "@dexera/api-client";
import { ChartCandlestickIcon, News01Icon, Wallet01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Fragment, type ReactNode } from "react";
import { HoverCard } from "@/components/arc/hover-card/hover-card";
import styles from "./assistant.module.css";
import { formatAge, sourceHref } from "./format";

const KIND: Record<EvidenceKind, { label: string; icon: typeof News01Icon }> = {
  market_data: { label: "Market data", icon: ChartCandlestickIcon },
  news: { label: "News", icon: News01Icon },
  account: { label: "Your account", icon: Wallet01Icon },
};

/** The evidence behind one `[n]`: read only, so it fits a hover card. */
function SourceCard({ citation, now }: { citation: Citation; now: number }) {
  const kind = KIND[citation.kind];
  return (
    <div className={styles.card}>
      <p className={styles.cardKind}>
        <HugeiconsIcon icon={kind.icon} size={14} strokeWidth={1.75} aria-hidden="true" />
        {kind.label}
      </p>
      <p className={styles.cardTitle}>{citation.title}</p>
      <p className={styles.cardMeta}>
        {citation.source}, {formatAge(citation.observed_at_ms, now)}
      </p>
      {sourceHref(citation.url) && <p className={styles.cardMeta}>Select to open the source</p>}
    </div>
  );
}

/** A compact numbered marker; hovering or focusing it shows the source. */
function CitationMarker({ citation, now }: { citation: Citation; now: number }) {
  const label = `Source ${citation.id}: ${citation.title}`;
  const href = sourceHref(citation.url);
  const marker = href ? (
    <a
      className={styles.cite}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label} (opens in a new tab)`}
    >
      {citation.id}
    </a>
  ) : (
    <button type="button" className={styles.cite} aria-label={label}>
      {citation.id}
    </button>
  );
  return (
    <HoverCard
      content={<SourceCard citation={citation} now={now} />}
      side="top"
      align="center"
      openDelay={200}
    >
      {marker}
    </HoverCard>
  );
}

/** Turns `[n]` markers into citation markers; unknown numbers stay as text. */
function inline(text: string, citations: readonly Citation[], now: number): ReactNode[] {
  return text.split(/(\[\d+\])/).map((part, index) => {
    const id = /^\[(\d+)\]$/.exec(part)?.[1];
    const citation = id ? citations.find((item) => String(item.id) === id) : undefined;
    if (!citation) return <Fragment key={index}>{part}</Fragment>;
    return <CitationMarker key={index} citation={citation} now={now} />;
  });
}

/** Paragraphs and "- " bullet lists; the reply is plain text, never HTML. */
export function ReplyText({
  text,
  citations,
  now,
}: {
  text: string;
  citations: readonly Citation[];
  now: number;
}) {
  const blocks = text.split(/\n{2,}/).filter((block) => block.trim());
  return (
    <div className={styles.text}>
      {blocks.map((block, index) => {
        const lines = block.split("\n");
        if (lines.every((line) => line.startsWith("- "))) {
          return (
            <ul key={index} className={styles.list}>
              {lines.map((line, item) => (
                <li key={item}>{inline(line.slice(2), citations, now)}</li>
              ))}
            </ul>
          );
        }
        return <p key={index}>{inline(block, citations, now)}</p>;
      })}
    </div>
  );
}
