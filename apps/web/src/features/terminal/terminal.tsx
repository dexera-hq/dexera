"use client";

import {
  API_ERRORS,
  type Instrument,
  type InstrumentId,
  type InstrumentList,
} from "@dexera/api-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { TextShimmer } from "@/components/arc/text-shimmer/text-shimmer";
import { TradingChart, type TradingChartHandle } from "@/components/trading-chart/trading-chart";
import { marketName } from "@/lib/market-format";
import { SITE } from "@/lib/site";
import { failureMessage } from "@/lib/web-client";
import { fetchInstruments } from "./api";
import { AssistantChat } from "./assistant-chat";
import { DEFAULT_INTERVAL, isTerminalInterval, type TerminalInterval } from "./format";
import { MarketHeader } from "./market-header";
import { RoomsChat } from "./rooms-chat";
import { type PanelTab, SidePanel } from "./side-panel";
import styles from "./terminal.module.css";
import { useMarket } from "./use-market";

type Account = { name: string; avatarSrc?: string };

/** What a tool tab from outside the terminal can read: the chart's market and its price. */
export type ToolContext = {
  instrument: Instrument;
  /** The latest price from the live ticker, read on demand so ticks re-render nothing. */
  currentPrice: () => number | undefined;
};

type Props = {
  /** The signed-in person, for their side of the assistant conversation. */
  account: Account;
  /** The catalog loaded on the server, or null when market data was unavailable. */
  catalog: InstrumentList | null;
  /** From the URL; ignored unless valid. */
  initialInstrument: string | null;
  initialInterval: string | null;
  /** More tool tabs after Era and Chat, such as Alerts. */
  tools?: (context: ToolContext) => PanelTab[];
};

/** The trading terminal: a chart of the selected market and a tabbed tool panel beside it. */
export function Terminal({
  account,
  catalog: serverCatalog,
  initialInstrument,
  initialInterval,
  tools,
}: Props) {
  const [catalog, setCatalog] = useState(serverCatalog);
  if (!catalog) return <CatalogUnavailable onLoaded={setCatalog} />;
  const first = catalog.instruments[0];
  if (!first) {
    return (
      <Shell>
        <EmptyState
          title="No markets yet"
          description="No instrument is available to chart. Check back soon."
        />
      </Shell>
    );
  }
  return (
    <Workspace
      account={account}
      instruments={catalog.instruments}
      initialInstrument={catalog.instruments.find((item) => item.id === initialInstrument) ?? first}
      initialInterval={isTerminalInterval(initialInterval) ? initialInterval : DEFAULT_INTERVAL}
      tools={tools}
    />
  );
}

function Workspace({
  account,
  instruments,
  initialInstrument,
  initialInterval,
  tools,
}: {
  account: Account;
  instruments: readonly Instrument[];
  initialInstrument: Instrument;
  initialInterval: TerminalInterval;
  tools: Props["tools"];
}) {
  const [instrument, setInstrument] = useState(initialInstrument);
  const [interval, setInterval] = useState(initialInterval);
  const chart = useRef<TradingChartHandle>(null);
  const market = useMarket(instrument.id, interval, chart);
  const label = marketName(instrument);
  const { ticker } = market;
  const currentPrice = useCallback(() => ticker.get()?.last, [ticker]);
  const changeInstrument = useCallback(
    (id: InstrumentId) => {
      const next = instruments.find((item) => item.id === id);
      if (next) setInstrument(next);
    },
    [instruments],
  );

  // Keep the selection in the URL so a reload or a shared link opens the same chart.
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("instrument", instrument.id);
    url.searchParams.set("interval", interval);
    window.history.replaceState(window.history.state, "", url);
  }, [instrument.id, interval]);

  const tabs = useMemo<PanelTab[]>(
    () => [
      {
        id: "assistant",
        label: SITE.assistant,
        content: (
          <AssistantChat
            context={{ instrument: instrument.id, interval }}
            marketLabel={label}
            account={account}
          />
        ),
      },
      // People chat with each other here; rooms are independent of the market on screen.
      { id: "chat", label: "Chat", content: <RoomsChat /> },
      ...(tools?.({ instrument, currentPrice }) ?? []),
    ],
    [instrument, interval, label, account, tools, currentPrice],
  );

  return (
    <main className={styles.workspace}>
      <div className={styles.chartColumn}>
        <MarketHeader
          instruments={instruments}
          instrument={instrument}
          onInstrumentChange={changeInstrument}
          interval={interval}
          onIntervalChange={setInterval}
          ticker={market.ticker}
          connection={market.connection}
        />
        <section className={styles.chartPane} aria-label={`${label} chart`}>
          <TradingChart
            ref={chart}
            bars={market.bars}
            precision={instrument.price_decimals}
            label={`${label}, ${interval} candles`}
            onReachStart={market.loadOlder}
          />
          {market.status.kind === "loading" && (
            <div className={styles.chartOverlay}>
              <TextShimmer>Loading chart</TextShimmer>
            </div>
          )}
          {market.status.kind === "error" && (
            <div className={styles.chartOverlay}>
              <Alert tone="danger" title={market.status.message} className={styles.chartAlert}>
                <Button type="button" variant="secondary" size="sm" onClick={market.retry}>
                  Try again
                </Button>
              </Alert>
            </div>
          )}
        </section>
      </div>
      <SidePanel tabs={tabs} />
    </main>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.srOnly}>Trading terminal</h1>
      </header>
      <main className={styles.unavailable}>{children}</main>
    </div>
  );
}

function CatalogUnavailable({ onLoaded }: { onLoaded: (catalog: InstrumentList) => void }) {
  const [state, setState] = useState<{ loading: boolean; message: string }>({
    loading: false,
    message: API_ERRORS.market_data_unavailable.error.message,
  });
  const retry = async () => {
    setState((current) => ({ ...current, loading: true }));
    try {
      onLoaded(await fetchInstruments());
    } catch (error) {
      setState({ loading: false, message: failureMessage(error, state.message) });
    }
  };
  return (
    <Shell>
      <Alert tone="danger" title={state.message}>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={state.loading}
          onClick={() => void retry()}
        >
          Try again
        </Button>
      </Alert>
    </Shell>
  );
}
