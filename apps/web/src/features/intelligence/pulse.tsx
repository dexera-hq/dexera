"use client";

import type {
  CotMarket,
  InstrumentId,
  MarketOutlook,
  MarketPulse,
  NewsOverview,
} from "@dexera/api-client";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { useState } from "react";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Icon } from "@/components/icon/icon";
import { SampleCircle } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { Direction } from "./direction";
import { NewsEmpty, noStories } from "./empty";
import styles from "./intelligence.module.css";
import { DIRECTION_LABELS, leanOf, storyCount, symbolOf } from "./labels";
import { Hours, LeanBar, leanSummary } from "./market-day";
import { MarketDetail } from "./market-detail";
import { byStories } from "./rank";
import { VirtualGrid } from "./virtual-grid";

/** One market's day at a glance: its stories, which way they lean, their hours and today's
 *  outlook in a word. Opening it shows the rest. A quiet market without an outlook has nothing
 *  more to show and does nothing. */
function MarketCard({
  market,
  overview,
  busiest,
  now,
  outlook,
  onOpen,
}: {
  market: MarketPulse;
  overview: NewsOverview;
  busiest: number;
  now: number;
  outlook: MarketOutlook | undefined;
  onOpen: (market: InstrumentId) => void;
}) {
  const symbol = symbolOf(market.instrument);
  const quiet = market.articles === 0;
  const body = (
    <>
      <span className={styles.cardHead}>
        <MarketLogo market={market.instrument} size={24} />
        <span className={styles.cardSymbol}>{symbol}</span>
        <span className={styles.cardCount}>
          {quiet ? "No stories" : storyCount(market.articles)}
        </span>
        {quiet && !outlook ? null : (
          <Icon icon={ArrowRight01Icon} size={16} className={styles.cardGo} />
        )}
      </span>
      <LeanBar market={market} />
      <Hours buckets={market.buckets} busiest={busiest} start={overview.start_ms} now={now} />
      <span className={styles.cardLean}>
        <span data-direction={leanOf(market.net)}>{leanSummary(market)}</span>
        {outlook ? (
          <span className={styles.cardOutlook}>
            Outlook <Direction direction={outlook.lean} />
          </span>
        ) : null}
      </span>
    </>
  );
  if (quiet && !outlook)
    return (
      <div className={styles.marketCard} data-quiet="">
        {body}
      </div>
    );
  return (
    <button
      type="button"
      className={styles.marketCard}
      data-quiet={quiet || undefined}
      aria-label={`${symbol}: ${quiet ? "no stories" : storyCount(market.articles)}, ${leanSummary(market).toLowerCase()}${outlook ? `, outlook ${DIRECTION_LABELS[outlook.lean].toLowerCase()}` : ""}. Show details.`}
      onClick={() => onOpen(market.instrument)}
    >
      {body}
    </button>
  );
}

/** A card per tracked market, or per chosen one: those the day's news touched first, busiest
 *  first, then the quiet ones in the same shape unless they are hidden. Only the cards near the
 *  view are drawn. A card opens its market's detail in a dialog. */
export function MarketPulses({
  overview,
  now,
  shown,
  hideQuiet,
  isToday,
  outlooks,
  maxConfidence,
  onPick,
  onPositioning,
  onSeasonality,
  onCalendar,
  onShowAll,
}: {
  overview: NewsOverview;
  now: number;
  isToday: boolean;
  /** Today's outlook by market: none for another day, or while it is unavailable. */
  outlooks: ReadonlyMap<InstrumentId, MarketOutlook>;
  maxConfidence: number;
  /** Markets to show; none is every one. */
  shown: InstrumentId[];
  hideQuiet: boolean;
  onPick: (market: InstrumentId) => void;
  onPositioning: (market: CotMarket) => void;
  onSeasonality: (market: InstrumentId) => void;
  /** Shows a day in the calendar. */
  onCalendar: (day: Date) => void;
  onShowAll: () => void;
}) {
  const [open, setOpen] = useState<InstrumentId | null>(null);
  // The last market opened stays in the dialog while it closes.
  const [last, setLast] = useState<InstrumentId | null>(null);
  const picked = overview.markets.filter(
    (market) => shown.length === 0 || shown.includes(market.instrument),
  );
  const ranked = byStories(picked);
  const busy = ranked.busy;
  const quiet = hideQuiet ? [] : ranked.quiet;
  const all = overview.markets.some((market) => market.articles > 0);
  // Without stories the cards still carry today's outlook.
  if (!all && outlooks.size === 0) return <NewsEmpty place="panel" {...noStories(isToday)} />;
  if (busy.length + quiet.length === 0)
    return (
      <NewsEmpty
        place="panel"
        title="No news for these markets"
        description="None of the markets shown had a story on this day."
        action={{ label: "Show every market", onClick: onShowAll }}
      />
    );
  const busiest = Math.max(
    1,
    ...overview.markets.flatMap((market) => market.buckets.map((cell) => cell.articles)),
  );
  const detail = overview.markets.find((market) => market.instrument === (open ?? last));
  return (
    <>
      <VirtualGrid
        className={styles.marketCards}
        items={[...busy, ...quiet]}
        keyOf={(market) => market.instrument}
        min={280}
        estimate={150}
        render={(market) => (
          <MarketCard
            market={market}
            overview={overview}
            busiest={busiest}
            now={now}
            outlook={outlooks.get(market.instrument)}
            onOpen={(instrument) => {
              setOpen(instrument);
              setLast(instrument);
            }}
          />
        )}
      />
      <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        {detail ? (
          <DialogContent
            title={symbolOf(detail.instrument)}
            leading={<MarketLogo market={detail.instrument} size={28} />}
            className={styles.marketDialog}
          >
            <MarketDetail
              market={detail}
              overview={overview}
              busiest={busiest}
              now={now}
              outlook={outlooks.get(detail.instrument)}
              maxConfidence={maxConfidence}
              onPick={onPick}
              onPositioning={onPositioning}
              onSeasonality={onSeasonality}
              onCalendar={onCalendar}
            />
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}

/** Fixed filler with the cards' layout. */
export function MarketSample() {
  return (
    <ul className={styles.marketCards}>
      {Array.from({ length: 6 }, (_, card) => (
        <li key={card} className={styles.marketCard}>
          <span className={styles.cardHead}>
            <SampleCircle size={24} />
            <span className={styles.cardSymbol}>Market</span>
            <span className={styles.cardCount}>Some stories</span>
          </span>
          <span className={styles.leanBar} />
          <span className={styles.hours} skullet-block="" />
          <span className={styles.cardLean}>
            <span>Leans</span>
            <span>Outlook</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
