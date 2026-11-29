"use client";

import type { Instrument, InstrumentId, WatchlistQuotes } from "@dexera/api-client";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { LoadingValue, SampleCircle, SampleRows } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { RowItem } from "@/components/rows/rows";
import {
  formatChange,
  formatPrice,
  marketName,
  marketTitle,
  priceDecimals,
} from "@/lib/market-format";
import styles from "./watchlists.module.css";

type Quote = WatchlistQuotes["quotes"][number];

/** One market of a list: the whole row opens its chart, and its end removes it from the list. */
export function MarketRow({
  id,
  opening,
  market,
  delisted,
  quote,
  waiting,
  delayed,
  charted,
  list,
  blocked,
  removing,
  onOpen,
  onRemove,
  onArrived,
}: {
  id: InstrumentId;
  opening: number | null;
  market: Instrument | undefined;
  delisted: boolean;
  quote: Quote | undefined;
  /** The list's first prices are on their way. */
  waiting: boolean;
  delayed: boolean;
  /** Its chart is on screen. */
  charted: boolean;
  list: string;
  blocked: boolean;
  removing: boolean;
  onOpen: (id: InstrumentId) => void;
  onRemove: (button: HTMLElement) => void;
  onArrived: (item: HTMLLIElement) => void;
}) {
  const title = marketTitle(id, market);
  const kind = !market
    ? "Unavailable"
    : delisted
      ? "Delisted"
      : market.kind === "perpetual"
        ? "Perpetual"
        : "Spot";
  return (
    <RowItem opening={opening} onArrived={onArrived}>
      <div className={styles.row} data-charted={charted || undefined}>
        <button
          type="button"
          className={styles.open}
          aria-label={`Open ${title} chart`}
          aria-current={charted || undefined}
          disabled={!market}
          onClick={() => onOpen(id)}
        >
          <MarketLogo market={id} />
          <span className={styles.market}>
            <span className={styles.symbol} title={title}>
              {market?.kind === "perpetual" ? market.base : market ? marketName(market) : id}
            </span>
            <span className={styles.kind}>{kind}</span>
          </span>
          <Price
            quote={quote}
            decimals={priceDecimals(market)}
            waiting={waiting && market !== undefined && !delisted}
            delayed={delayed}
          />
        </button>
        <div className={styles.rowActions}>
          <Tooltip content="Remove" side="bottom">
            <button
              type="button"
              className={styles.remove}
              data-remove={id}
              aria-label={`Remove ${title} from ${list}`}
              aria-disabled={blocked || undefined}
              aria-busy={removing || undefined}
              onClick={(event) => {
                if (!blocked && !removing) onRemove(event.currentTarget);
              }}
            >
              <Icon icon={Cancel01Icon} />
            </button>
          </Tooltip>
        </div>
      </div>
    </RowItem>
  );
}

/** The last price over its 24 hour change. Plain text: a list of rolling digits would never rest. */
function Price({
  quote,
  decimals,
  waiting,
  delayed,
}: {
  quote: Quote | undefined;
  decimals: number;
  waiting: boolean;
  delayed: boolean;
}) {
  if (!quote) {
    return (
      <span className={waiting ? styles.waiting : styles.price}>
        {waiting ? (
          <>
            <LoadingValue width="7ch" />
            <LoadingValue width="5ch" />
          </>
        ) : (
          <span className={styles.none}>
            <span aria-hidden="true">–</span>
            <span className={styles.srOnly}>No price</span>
          </span>
        )}
      </span>
    );
  }
  const direction = quote.change_24h > 0 ? "up" : quote.change_24h < 0 ? "down" : undefined;
  return (
    <span className={styles.price}>
      <span>{formatPrice(quote.last, decimals)}</span>
      <span className={styles.change} data-direction={delayed ? undefined : direction}>
        {formatChange(quote.change_24h)}
      </span>
    </span>
  );
}

/** The toolbar and rows of a list that has not loaded. */
export function WatchlistSample() {
  return (
    <div className={styles.body}>
      <div className={styles.toolbar}>
        <div className={styles.selectorSample} skullet-block="" />
        <div className={styles.actionsSample} />
      </div>
      <div className={styles.sampleRows}>
        <SampleRows row={styles.sampleRow} icon={<SampleCircle size={28} />}>
          <span className={styles.market}>
            <span className={styles.symbol}>Filler</span>
            <span className={styles.kind}>Filler kind</span>
          </span>
          <span className={styles.price}>
            <span>Filler</span>
            <span className={styles.change}>Change</span>
          </span>
        </SampleRows>
      </div>
    </div>
  );
}
