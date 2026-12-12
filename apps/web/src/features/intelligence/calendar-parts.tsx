"use client";

/** Small pieces every calendar view draws the same way: impact bars, topic icons, an event's
 *  badges and the markets it usually moves. */
import type { CalendarEvent, EconomicSector, EventImportance } from "@dexera/api-client";
import {
  BankIcon,
  BitcoinIcon,
  Briefcase01Icon,
  ChartBarLineIcon,
  ChartLineData01Icon,
  ContainerTruck01Icon,
  CourtHouseIcon,
  Factory01Icon,
  Home01Icon,
  MoreHorizontalIcon,
  PercentIcon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons";
import type { HugeiconsIconProps } from "@hugeicons/react";
import { Badge } from "@/components/arc/badge/badge";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { MarketLogo } from "@/components/market-logo/market-logo";
import styles from "./calendar.module.css";
import { NOTE_LABELS } from "./context-labels";
import { symbolOf } from "./labels";

export const SECTOR_ICONS = {
  prices: PercentIcon,
  jobs: Briefcase01Icon,
  money: BankIcon,
  gdp: ChartLineData01Icon,
  business: Factory01Icon,
  consumer: ShoppingBag01Icon,
  housing: Home01Icon,
  trade: ContainerTruck01Icon,
  government: CourtHouseIcon,
  market: ChartBarLineIcon,
  crypto: BitcoinIcon,
  other: MoreHorizontalIcon,
} satisfies Record<EconomicSector, HugeiconsIconProps["icon"]>;

const IMPACT_BARS = { low: 1, medium: 2, high: 3 } satisfies Record<EventImportance, number>;

/** Three bars, as many lit as the event matters. Named when `label` is given, else decorative. */
export function ImpactBars({ importance, label }: { importance: EventImportance; label?: string }) {
  const lit = IMPACT_BARS[importance];
  return (
    <span
      className={styles.impactBars}
      data-importance={importance}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {[1, 2, 3].map((bar) => (
        <span key={bar} className={styles.impactBar} data-on={bar <= lit || undefined} />
      ))}
    </span>
  );
}

/** What is unusual about when an event happens: a note such as a holiday, and "Expected" while
 *  its date is not confirmed. */
export function EventTags({ event }: { event: CalendarEvent }) {
  return (
    <>
      {event.note ? <Badge tone="neutral">{NOTE_LABELS[event.note]}</Badge> : null}
      {event.tentative ? <Badge tone="info">Expected</Badge> : null}
    </>
  );
}

/** The markets an event usually moves: "Moves", the first `limit` logos, then how many more. */
export function MovesMarkets({
  markets,
  limit,
  className,
}: {
  markets: CalendarEvent["markets"];
  limit: number;
  className?: string;
}) {
  const names = `Usually moves ${markets.map(symbolOf).join(", ")}`;
  const more = markets.length - limit;
  return (
    <Tooltip content={names} appearance="compact">
      <span className={[styles.moves, className].filter(Boolean).join(" ")} aria-label={names}>
        <span className={styles.movesLabel}>Moves</span>
        <span className={styles.movesIcons} aria-hidden="true">
          {markets.slice(0, limit).map((market) => (
            <MarketLogo key={market} market={market} size={20} />
          ))}
          {more > 0 ? <span className={styles.movesMore}>+{more}</span> : null}
        </span>
      </span>
    </Tooltip>
  );
}
