"use client";

import type { Instrument, InstrumentId, Ticker } from "@dexera/api-client";
import { ArrowDownRight01Icon, ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { Badge } from "@/components/arc/badge/badge";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Icon } from "@/components/icon/icon";
import { AnimatedCounter } from "@/components/rare/animated-counter/animated-counter";
import { change24h, formatPrice, formatVolume } from "@/lib/market-format";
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
} as const;

type Props = {
  instruments: readonly Instrument[];
  instrument: Instrument;
  onInstrumentChange: (id: InstrumentId) => void;
  interval: TerminalInterval;
  onIntervalChange: (interval: TerminalInterval) => void;
  /** Read inside `Quote` only, so a tick re-renders the price and nothing else. */
  ticker: ValueStore<Ticker>;
  connection: Connection;
};

export function MarketHeader({
  instruments,
  instrument,
  onInstrumentChange,
  interval,
  onIntervalChange,
  ticker,
  connection,
}: Props) {
  return (
    <header className={styles.header}>
      <h1 className={styles.srOnly}>{TERMINAL_TITLE}</h1>
      <div className={styles.market}>
        <InstrumentPicker
          instruments={instruments}
          instrument={instrument}
          onInstrumentChange={onInstrumentChange}
        />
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
          {connection === "reconnecting" ? (
            <Badge size="sm" tone="warning">
              {connectionLabel[connection]}
            </Badge>
          ) : (
            <span className={styles.srOnly}>{connectionLabel[connection]}</span>
          )}
        </span>
      </div>
      <Quote feed={ticker} instrument={instrument} />
    </header>
  );
}

/** The last price, 24 hour change and statistics; the only part re-rendered on each tick. */
function Quote({ feed, instrument }: { feed: ValueStore<Ticker>; instrument: Instrument }) {
  const ticker = useStoreValue(feed);
  const change = ticker ? change24h(ticker) : 0;
  const decimals = instrument.price_decimals;
  return (
    <div className={styles.quote} aria-live="off">
      {/* data-value carries the formatted price, which the rolling digits only show. */}
      <p className={styles.price} data-value={ticker ? formatPrice(ticker.last, decimals) : ""}>
        <span className={styles.srOnly}>Last price </span>
        {ticker ? <AnimatedCounter value={ticker.last} decimals={decimals} /> : "–"}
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
          "–"
        )}
      </p>
      <dl className={styles.stats}>
        <div>
          <dt>24h high</dt>
          <dd>{ticker ? <AnimatedCounter value={ticker.high_24h} decimals={decimals} /> : "–"}</dd>
        </div>
        <div>
          <dt>24h low</dt>
          <dd>{ticker ? <AnimatedCounter value={ticker.low_24h} decimals={decimals} /> : "–"}</dd>
        </div>
        <div>
          <dt>24h volume</dt>
          <dd>{ticker ? `${formatVolume(ticker.volume_24h)} ${instrument.base}` : "–"}</dd>
        </div>
      </dl>
    </div>
  );
}
