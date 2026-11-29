"use client";

import type { Instrument, InstrumentId, Ticker } from "@dexera/api-client";
import { ArrowDownRight01Icon, ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { Badge } from "@/components/arc/badge/badge";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { LoadingValue } from "@/components/loading/loading";
import { AnimatedCounter } from "@/components/rare/animated-counter/animated-counter";
import { change24h, formatPrice, formatVolume, type MarketCatalog } from "@/lib/market-format";
import { useStoreValue, type ValueStore } from "@/lib/value-store";
import {
  isTerminalInterval,
  TERMINAL_INTERVALS,
  TERMINAL_TITLE,
  type TerminalInterval,
} from "./format";
import { InstrumentPicker } from "./instrument-picker";
import styles from "./terminal.module.css";
import type { Connection } from "./use-market";

const intervalOptions = TERMINAL_INTERVALS.map((value) => ({ value, label: value }));

const connectionLabel = {
  connecting: "Connecting to live prices",
  live: "Live prices",
  reconnecting: "Reconnecting",
  history: "Delisted",
} as const satisfies Record<Connection, string>;

/** What the Delisted badge's tooltip explains. */
const DELISTED_HELP =
  "No longer listed on the venue. The chart shows its stored history only: no live prices, and alerts on it can’t trigger until it’s listed again.";

type Props = {
  catalog: MarketCatalog;
  instrument: Instrument;
  onInstrumentChange: (id: InstrumentId) => void;
  interval: TerminalInterval;
  onIntervalChange: (interval: TerminalInterval) => void;
  /** Read inside `Quote` only, so a tick re-renders the price and nothing else. */
  ticker: ValueStore<Ticker>;
  connection: Connection;
  watchlistAction?: ReactNode;
  notice?: ReactNode;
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
  notice,
}: Props) {
  return (
    <header className={styles.header}>
      <h1 className={styles.srOnly}>{TERMINAL_TITLE}</h1>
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
      <Quote feed={ticker} instrument={instrument} waiting={connection === "connecting"} />
      {notice && <div className={styles.notice}>{notice}</div>}
    </header>
  );
}

/** The last price, 24 hour change and statistics; the only part re-rendered on each tick. */
function Quote({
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
      <dl className={styles.stats}>
        <div>
          <dt>24h high</dt>
          <dd>
            {ticker ? (
              <AnimatedCounter value={ticker.high_24h} decimals={decimals} />
            ) : (
              missing("8ch")
            )}
          </dd>
        </div>
        <div>
          <dt>24h low</dt>
          <dd>
            {ticker ? (
              <AnimatedCounter value={ticker.low_24h} decimals={decimals} />
            ) : (
              missing("8ch")
            )}
          </dd>
        </div>
        <div>
          <dt>24h volume</dt>
          <dd>
            {ticker ? `${formatVolume(ticker.volume_24h)} ${instrument.base}` : missing("9ch")}
          </dd>
        </div>
      </dl>
    </div>
  );
}
