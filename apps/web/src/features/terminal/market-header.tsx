"use client";

import { API_LIMITS, type Instrument, type InstrumentId, type Ticker } from "@dexera/api-client";
import { ArrowDownRight01Icon, ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import type { CSSProperties, ReactNode } from "react";
import { Badge } from "@/components/arc/badge/badge";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { LoadingValue } from "@/components/loading/loading";
import { AnimatedCounter } from "@/components/rare/animated-counter/animated-counter";
import {
  change24h,
  FUNDING_EVERY,
  formatAnnualFunding,
  formatChange,
  formatCountdown,
  formatFundingRate,
  formatPrice,
  formatUsdCompact,
  formatVolume,
  fundingPayer,
  type MarketCatalog,
  premium,
  rangePosition,
} from "@/lib/market-format";
import { clamp } from "@/lib/scale";
import { SECOND_MS, timeOf } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { useStoreValue, type ValueStore } from "@/lib/value-store";
import {
  isTerminalInterval,
  TERMINAL_INTERVALS,
  TERMINAL_TITLE,
  type TerminalInterval,
} from "./format";
import { InstrumentPicker } from "./instrument-picker";
import styles from "./terminal.module.css";
import type { MarketConnection } from "./use-market";

const intervalOptions = TERMINAL_INTERVALS.map((value) => ({ value, label: value }));

const connectionLabel = {
  connecting: "Connecting to live prices",
  live: "Live prices",
  reconnecting: "Reconnecting",
  history: "Delisted",
} as const satisfies Record<MarketConnection, string>;

/** What the Delisted badge's tooltip explains. */
const DELISTED_HELP =
  "No longer listed on the venue. The chart shows its stored history only: no live prices, and alerts on it can’t trigger until it’s listed again.";

type Props = {
  catalog: MarketCatalog;
  instrument: Instrument;
  onInstrumentChange: (id: InstrumentId) => void;
  interval: TerminalInterval;
  onIntervalChange: (interval: TerminalInterval) => void;
  /** Read inside `PrimaryQuote` and `MarketStats` only, so a tick re-renders them and nothing
   *  else. */
  ticker: ValueStore<Ticker>;
  connection: MarketConnection;
  /** Beside the market button, such as the Favorites star. */
  watchlistAction?: ReactNode;
};

export function MarketHeader({
  catalog,
  instrument,
  onInstrumentChange,
  interval,
  onIntervalChange,
  ticker,
  connection,
  watchlistAction,
}: Props) {
  const waiting = connection === "connecting";
  return (
    <header className={styles.header}>
      <h1 className={styles.srOnly}>{TERMINAL_TITLE}</h1>
      <div className={styles.headerMain}>
        <div className={styles.market}>
          <InstrumentPicker
            catalog={catalog}
            instrument={instrument}
            onInstrumentChange={onInstrumentChange}
          />
          {watchlistAction}
        </div>
        <div className={styles.tools}>
          <SegmentedControl
            className={styles.intervals}
            label="Interval"
            options={intervalOptions}
            value={interval}
            onValueChange={(value) => {
              if (isTerminalInterval(value)) onIntervalChange(value);
            }}
          />
          {/* A healthy stream needs no badge; prices that may be stale do. */}
          <span role="status">
            {connection === "history" ? (
              <Tooltip content={DELISTED_HELP} side="bottom">
                {/* Focusable, so the explanation reaches the keyboard and screen readers too. */}
                <span className={styles.badgeTrigger} tabIndex={0}>
                  <Badge size="sm" tone="warning">
                    {connectionLabel[connection]}
                  </Badge>
                </span>
              </Tooltip>
            ) : connection === "reconnecting" ? (
              <Badge size="sm" tone="warning">
                {connectionLabel[connection]}
              </Badge>
            ) : (
              <span className={styles.srOnly}>{connectionLabel[connection]}</span>
            )}
          </span>
        </div>
        <PrimaryQuote feed={ticker} instrument={instrument} waiting={waiting} />
      </div>
      <MarketStats feed={ticker} instrument={instrument} waiting={waiting} />
    </header>
  );
}

/** The last price and 24 hour change; re-rendered on ticks without touching the chart or panel. */
function PrimaryQuote({
  feed,
  instrument,
  waiting,
}: {
  feed: ValueStore<Ticker>;
  instrument: Instrument;
  /** The first tick is on its way; without one coming, the values read as unknown. */
  waiting: boolean;
}) {
  const ticker = useStoreValue(feed);
  const change = ticker ? change24h(ticker) : 0;
  const decimals = instrument.price_decimals;
  const missing = (width: string) => (waiting ? <LoadingValue width={width} /> : "–");
  return (
    <div className={styles.quote} aria-live="off">
      {/* data-value carries the formatted price, which the rolling digits only show. */}
      <p className={styles.price} data-value={ticker ? formatPrice(ticker.last, decimals) : ""}>
        <span className={styles.srOnly}>Last price </span>
        {ticker ? <AnimatedCounter value={ticker.last} decimals={decimals} /> : missing("5.7ch")}
      </p>
      <p className={styles.change}>
        {ticker && (
          <Icon
            icon={change >= 0 ? ArrowUpRight01Icon : ArrowDownRight01Icon}
            size={14}
            strokeWidth={2}
          />
        )}
        <span className={styles.srOnly}>24 hour change </span>
        {ticker ? (
          <AnimatedCounter
            value={change * 100}
            decimals={2}
            prefix={change >= 0 ? "+" : undefined}
            suffix="%"
          />
        ) : (
          missing("8ch")
        )}
      </p>
    </div>
  );
}

/** What each statistic means, behind its label. */
const STAT_HELP = {
  mark: "The price margin and liquidations use.",
  oracle: "The venue’s index, from spot prices on other exchanges.",
  funding: `Paid between longs and shorts ${FUNDING_EVERY}, so the perpetual follows the oracle.`,
  openInterest: "Open positions on one side, valued at the mark price.",
  range: "Lowest and highest price over the last 24 hours, and where the price is now.",
  leverage: "The most leverage the venue allows on this market.",
} as const;

/**
 * The market's statistics under the header bar, grouped by what a trader reads them for: the
 * prices a perpetual settles on, what holding it costs and how crowded it is, then the day.
 * Spot markets show the day alone. Narrower columns trade the row for a grid of four, and a
 * phone keeps one row of what matters most there (funding, open interest and volume, or a spot
 * market's range and volume) rather than a strip that scrolls out of sight or pushes the tool
 * panel below the fold.
 */
function MarketStats({
  feed,
  instrument,
  waiting,
}: {
  feed: ValueStore<Ticker>;
  instrument: Instrument;
  waiting: boolean;
}) {
  const ticker = useStoreValue(feed);
  const perpetual = ticker?.perpetual;
  const decimals = instrument.price_decimals;
  // Unknown until the first tick; a perpetual whose venue stops reporting these reads "–".
  const missing = (width: string) => (waiting ? <LoadingValue width={width} /> : "–");
  const price = (value: number) => formatPrice(value, decimals);
  return (
    <dl className={styles.stats} aria-live="off">
      {instrument.kind === "perpetual" && (
        <>
          <Stat
            label="Mark"
            help={
              perpetual
                ? `${STAT_HELP.mark} ${formatChange(Math.abs(premium(perpetual)))} ${premium(perpetual) >= 0 ? "above" : "below"} the oracle at ${price(perpetual.oracle)}.`
                : STAT_HELP.mark
            }
          >
            {perpetual ? price(perpetual.mark) : missing("7ch")}
          </Stat>
          <Stat label="Oracle" help={STAT_HELP.oracle}>
            {perpetual ? price(perpetual.oracle) : missing("7ch")}
          </Stat>
          <Stat
            label="Funding"
            help={
              perpetual
                ? `${fundingPayer(perpetual.funding_rate)} ${FUNDING_EVERY}: ${formatAnnualFunding(perpetual.funding_rate)} a year at this rate. Next payment at ${timeOf(perpetual.next_funding_ms)}.`
                : STAT_HELP.funding
            }
            group
            essential
          >
            {perpetual ? (
              <span className={styles.funding}>
                <span>{formatFundingRate(perpetual.funding_rate)}</span>
                <FundingClock next={perpetual.next_funding_ms} />
              </span>
            ) : (
              missing("12ch")
            )}
          </Stat>
          <Stat label="Open interest" help={STAT_HELP.openInterest} essential>
            {perpetual ? formatUsdCompact(perpetual.open_interest) : missing("6ch")}
          </Stat>
          <Stat label="Max leverage" help={STAT_HELP.leverage}>
            {perpetual?.max_leverage === undefined ? missing("3ch") : `${perpetual.max_leverage}x`}
          </Stat>
        </>
      )}
      <Stat
        label="24h range"
        help={STAT_HELP.range}
        group
        wide
        essential={instrument.kind === "spot"}
      >
        {ticker ? (
          <span className={styles.range}>
            <span>{price(ticker.low_24h)}</span>
            <span
              className={styles.rangeTrack}
              style={{ "--position": rangePosition(ticker) } as CSSProperties}
              aria-hidden="true"
            />
            <span>{price(ticker.high_24h)}</span>
          </span>
        ) : (
          missing("18ch")
        )}
      </Stat>
      <Stat label="24h volume" essential>
        {ticker ? `${formatVolume(ticker.volume_24h)} ${instrument.base}` : missing("9ch")}
      </Stat>
    </dl>
  );
}

/**
 * One statistic. A label with `help` explains it in a tooltip that a tap opens too. `group`
 * starts a group, `wide` takes two columns of the grid, and only `essential` ones show on a phone.
 */
function Stat({
  label,
  help,
  group,
  wide,
  essential,
  children,
}: {
  label: string;
  help?: string;
  group?: boolean;
  wide?: boolean;
  essential?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={styles.stat}
      data-group={group || undefined}
      data-wide={wide || undefined}
      data-essential={essential || undefined}
    >
      <dt>
        {help ? (
          <Tooltip content={help} side="bottom" openOnPress>
            <button type="button" className={styles.statLabel}>
              {label}
            </button>
          </Tooltip>
        ) : (
          label
        )}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * Time to the next funding payment, ticking each second on its own so the rest of the header
 * renders only on ticks. The ring empties as the payment nears.
 */
function FundingClock({ next }: { next: number }) {
  const now = useNow(SECOND_MS);
  const left = next - now;
  const remaining = clamp(left / (API_LIMITS.funding_interval_seconds * SECOND_MS), 0, 1);
  return (
    <span className={styles.clock}>
      <svg className={styles.clockRing} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6" pathLength={1} />
        <circle cx="8" cy="8" r="6" pathLength={1} strokeDashoffset={1 - remaining} />
      </svg>
      <span className={styles.srOnly}>Next payment in </span>
      {/* Until the next tick brings the next payment's time. */}
      {left > 0 ? formatCountdown(left) : "Paying"}
    </span>
  );
}
