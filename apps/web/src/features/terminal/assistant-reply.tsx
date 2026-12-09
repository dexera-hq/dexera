"use client";

import type { Citation, EvidenceKind, ToolName } from "@dexera/api-client";
import {
  ChartCandlestickIcon,
  ChartLineData01Icon,
  News01Icon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useMemo } from "react";
import { Icon } from "@/components/icon/icon";
import { WebSearchCitation, type WebSource } from "@/components/rare/web-search/web-search";
import { relativeTime } from "@/lib/time";
import { sourceHref } from "./format";

/** Each tool's icon, beside its label while the assistant runs it. */
export const TOOL_ICON: Record<ToolName, IconSvgElement> = {
  market_candles: ChartCandlestickIcon,
  market_ticker: ChartLineData01Icon,
  news_search: News01Icon,
  account_data: Wallet01Icon,
};

const KIND: Record<EvidenceKind, { label: string; icon: IconSvgElement }> = {
  market_data: { label: "Market data", icon: ChartCandlestickIcon },
  news: { label: "News", icon: News01Icon },
  account: { label: "Your account", icon: Wallet01Icon },
};

/** A citation as a source card and chip show it: its kind's icon, who published it, and when. */
export function citationSource(citation: Citation, now: number): WebSource {
  const kind = KIND[citation.kind];
  return {
    id: String(citation.id),
    title: citation.title,
    site: citation.source,
    url: sourceHref(citation.url) ?? undefined,
    snippet: `${kind.label}, ${relativeTime(citation.observed_at_ms, now)}`,
    icon: <Icon icon={kind.icon} />,
  };
}

/** A reply's citations as sources. Citations only grow, and a source's age is read when it arrives. */
export function useSources(citations: readonly Citation[]): readonly WebSource[] {
  return useMemo(() => {
    const now = Date.now();
    return citations.map((citation) => citationSource(citation, now));
  }, [citations]);
}

/** The `[n]` in a reply's text, as a chip that previews its source; unknown numbers stay text. */
export function citer(sources: readonly WebSource[]) {
  return (id: number) => {
    const source = sources.find((item) => item.id === String(id));
    if (!source) return null;
    return <WebSearchCitation source={source} index={id} label={`Source ${id}: ${source.title}`} />;
  };
}
