"use client";

import type {
  CotMarket,
  InstrumentId,
  MarketOutlook,
  MarketPulse,
  NewsOverview,
  PulseBucket,
} from "@dexera/api-client";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { type CSSProperties, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Icon } from "@/components/icon/icon";
import { SampleCircle } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { bucketAt, hourRange, isAhead } from "./day";
import { Direction } from "./direction";
import { NewsEmpty, noStories } from "./empty";
import { HourAxis } from "./hour-axis";
import styles from "./intelligence.module.css";
import { DIRECTION_LABELS, leanOf, storyCount, symbolOf } from "./labels";
import { OutlookDetail } from "./outlook";
import { byStories } from "./rank";
import { VirtualGrid } from "./virtual-grid";

const toneOf = (cell: PulseBucket) =>
  cell.articles === 0 ? "empty" : (leanOf(cell.net) ?? "even");

/** A column per hour, as tall as its share of the busiest hour; hours still to come are hollow.
 *  `active` lifts one column and dims the rest. */
function Hours({
  buckets,
  busiest,
  start,
  now,
  active = null,
  onActive,
}: {
  buckets: PulseBucket[];
  busiest: number;
  /** When the day begins. */
  start: number;
  now: number;
  active?: number | null;
  /** The column under the pointer, or null once it leaves. */
  onActive?: (hour: number | null) => void;
}) {
  return (
    <span
      className={styles.hours}
      aria-hidden="true"
      data-scrubbing={active === null ? undefined : ""}
      onPointerMove={
        onActive
          ? (event) => {
              const box = event.currentTarget.getBoundingClientRect();
              onActive(bucketAt(event.clientX, box.left, box.width, buckets.length));
            }
          : undefined
      }
      onPointerLeave={onActive ? () => onActive(null) : undefined}
    >
      {buckets.map((cell, index) => (
        <span
          key={index}
          className={styles.hour}
          data-tone={toneOf(cell)}
          data-future={isAhead(start, index, now) || undefined}
          data-active={index === active || undefined}
          style={{ "--height": cell.articles / busiest } as CSSProperties}
        />
      ))}
    </span>
  );
}

/** How the day's stories split between up, down and neither; an empty track when there are none. */
function LeanBar({ market }: { market: MarketPulse }) {
  const share = (count: number) => `${(count / Math.max(1, market.articles)) * 100}%`;
  return (
    <span className={styles.leanBar} aria-hidden="true">
      {(
        [
          ["up", market.up],
          ["even", market.mixed],
          ["down", market.down],
        ] as const
      )
        .filter(([, count]) => count > 0)
        .map(([direction, count]) => (
          <span key={direction} data-direction={direction} style={{ width: share(count) }} />
        ))}
    </span>
  );
}

/** The card's verdict, from the same strength-weighted balance that colors it. */
function leanSummary(market: MarketPulse) {
  if (market.articles === 0) return "Quiet";
  const lean = leanOf(market.net);
  if (lean) return DIRECTION_LABELS[lean];
  return market.up > 0 ? "Split" : "No clear lean";
}

/** What one hour held, for the line under a card's columns. */
function hourLine(overview: NewsOverview, market: MarketPulse, hour: number, now: number) {
  const time = hourRange(overview.start_ms, hour);
  if (isAhead(overview.start_ms, hour, now)) return { time, text: "Still to come" };
  const cell = market.buckets[hour];
  if (!cell || cell.articles === 0) return { time, text: "No stories" };
  const lean = leanOf(cell.net);
  return { time, text: `${storyCount(cell.articles)}${lean ? `, leaning ${lean}` : ""}`, lean };
}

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

/** Everything about one market's day: its stories hour by hour, today's outlook with what each
 *  source says, and ways on to its stories, positioning and seasons. */
function MarketDetail({
  market,
  overview,
  busiest,
  now,
  outlook,
  maxConfidence,
  onPick,
  onPositioning,
  onSeasonality,
}: {
  market: MarketPulse;
  overview: NewsOverview;
  busiest: number;
  now: number;
  outlook: MarketOutlook | undefined;
  maxConfidence: number;
  onPick: (market: InstrumentId) => void;
  onPositioning: (market: CotMarket) => void;
  onSeasonality: (market: InstrumentId) => void;
}) {
  const [hour, setHour] = useState<number | null>(null);
  const quiet = market.articles === 0;
  const line = hour === null ? null : hourLine(overview, market, hour, now);
  const futures = outlook?.positioning?.market;
  return (
    <div className={styles.marketDetail}>
      <section className={styles.marketSection} aria-label="News">
        <span className={styles.cardLean}>
          <span data-direction={leanOf(market.net)}>
            {quiet
              ? "No stories"
              : `${storyCount(market.articles)}, ${leanSummary(market).toLowerCase()}`}
          </span>
          <span className={styles.cardSplit}>
            <span data-direction={market.up ? "up" : undefined}>{market.up} up</span>
            <span data-direction={market.down ? "down" : undefined}>{market.down} down</span>
          </span>
        </span>
        <LeanBar market={market} />
        <Hours
          buckets={market.buckets}
          busiest={busiest}
          start={overview.start_ms}
          now={now}
          active={hour}
          onActive={quiet ? undefined : setHour}
        />
        {line ? (
          <span className={styles.readout} aria-hidden="true">
            <span>{line.time}</span>
            <span data-direction={line.lean}>{line.text}</span>
          </span>
        ) : (
          <HourAxis start={overview.start_ms} />
        )}
      </section>
      {outlook ? <OutlookDetail outlook={outlook} maxConfidence={maxConfidence} now={now} /> : null}
      <div className={styles.marketActions}>
        {quiet ? null : (
          <Button size="sm" onClick={() => onPick(market.instrument)}>
            Read the stories
          </Button>
        )}
        {futures ? (
          <Button size="sm" variant="secondary" onClick={() => onPositioning(futures)}>
            Positioning
          </Button>
        ) : null}
        {outlook ? (
          <Button size="sm" variant="secondary" onClick={() => onSeasonality(market.instrument)}>
            Seasonality
          </Button>
        ) : null}
      </div>
    </div>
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
