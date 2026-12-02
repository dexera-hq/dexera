"use client";

import {
  API_ERRORS,
  type Instrument,
  type InstrumentId,
  type InstrumentList,
} from "@dexera/api-client";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { ResizablePanel } from "@/components/arc/resizable-panels/resizable-panels";
import { Chart, type ChartHandle } from "@/components/chart/chart";
import type { PriceLine } from "@/components/chart/types";
import { LoadingOverlay } from "@/components/loading/loading";
import { flexiblePane, Panes, usePane } from "@/components/panes/panes";
import { focusFell } from "@/lib/focus";
import { findMarket, isDelisted, type MarketCatalog, marketName } from "@/lib/market-format";
import type { PaneState } from "@/lib/panes";
import { SITE } from "@/lib/site";
import { failureMessage } from "@/lib/web-client";
import { fetchInstruments } from "./api";
import { AssistantChat } from "./assistant-chat";
import { FavoriteMarket } from "./favorite-market";
import {
  DEFAULT_INTERVAL,
  isTerminalInterval,
  TERMINAL_TITLE,
  type TerminalInterval,
} from "./format";
import { ChartSample } from "./loading-samples";
import { MarketHeader } from "./market-header";
import { RoomsChat } from "./rooms-chat";
import { type PanelTab, SidePanel } from "./side-panel";
import styles from "./terminal.module.css";
import { useChartPreferences } from "./use-chart-preferences";
import { useMarket } from "./use-market";
import { useWatchlists } from "./use-watchlists";
import { WatchlistPanel } from "./watchlist-panel";

type Account = { name: string; avatarSrc?: string };

/** What a tool tab from outside the terminal can read and do with the chart's market. */
export type ToolContext = {
  instrument: Instrument;
  catalog: MarketCatalog;
  /** The latest price from the live ticker, read on demand so ticks re-render nothing. */
  currentPrice: () => number | undefined;
  /** Switches the chart to another market from the catalog. */
  onSelectInstrument: (id: InstrumentId) => void;
};

type Props = {
  /** The signed-in person, for their side of the assistant conversation. */
  account: Account;
  /** The catalog loaded on the server, or null when market data was unavailable. */
  catalog: InstrumentList | null;
  /** From the URL; ignored unless valid. */
  initialInstrument: string | null;
  initialInterval: string | null;
  /** The tool panel's width and state, from its preference cookie. */
  initialTools: PaneState;
  /** More tool tabs after Era and Chat, such as Alerts and Positions. */
  tools?: (context: ToolContext) => PanelTab[];
  /** Read-only horizontal price lines drawn on the chart for the active market. */
  priceLines?: (context: ToolContext) => readonly PriceLine[];
};

/** The trading terminal: a chart of the selected market and a tabbed tool panel beside it. */
export function Terminal({
  account,
  catalog: serverCatalog,
  initialInstrument,
  initialInterval,
  initialTools,
  tools,
  priceLines,
}: Props) {
  const [catalog, setCatalog] = useState(serverCatalog);
  // Loaded by the person's Try again, whose button goes with the page it was on.
  const [recovered, setRecovered] = useState(false);
  if (!catalog) {
    return (
      <CatalogUnavailable
        onLoaded={(next) => {
          setCatalog(next);
          setRecovered(true);
        }}
      />
    );
  }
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
      catalog={catalog}
      initialInstrument={(initialInstrument && findMarket(catalog, initialInstrument)) || first}
      initialInterval={isTerminalInterval(initialInterval) ? initialInterval : DEFAULT_INTERVAL}
      initialTools={initialTools}
      tools={tools}
      priceLines={priceLines}
      focusChart={recovered}
    />
  );
}

function Workspace({
  account,
  catalog,
  initialInstrument,
  initialInterval,
  initialTools,
  tools,
  priceLines,
  focusChart,
}: {
  account: Account;
  /** Its delisted markets can be charted from their stored history, with nothing live. */
  catalog: MarketCatalog;
  initialInstrument: Instrument;
  initialInterval: TerminalInterval;
  initialTools: PaneState;
  tools: Props["tools"];
  priceLines: Props["priceLines"];
  /** The plot takes focus as the workspace appears, from a control that went with the page before. */
  focusChart: boolean;
}) {
  const [instrument, setInstrument] = useState(initialInstrument);
  const toolsPane = usePane("tools", initialTools);
  const [interval, setInterval] = useState(initialInterval);
  const chart = useRef<ChartHandle>(null);
  useEffect(() => {
    if (focusChart && focusFell()) chart.current?.focus();
  }, [focusChart]);
  const market = useMarket(instrument.id, interval, chart, !isDelisted(catalog, instrument.id));
  const preferences = useChartPreferences(instrument.id);
  const watchlists = useWatchlists();
  const watchlistPanel = useRef<HTMLDivElement>(null);
  const label = marketName(instrument);
  const { ticker } = market;
  const currentPrice = useCallback(() => ticker.get()?.last, [ticker]);
  const changeInstrument = useCallback(
    (id: InstrumentId) => {
      const next = findMarket(catalog, id);
      if (next) setInstrument(next);
    },
    [catalog],
  );

  // Keep the selection in the URL so a reload or a shared link opens the same chart.
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("instrument", instrument.id);
    url.searchParams.set("interval", interval);
    window.history.replaceState(window.history.state, "", url);
  }, [instrument.id, interval]);

  const toolContext = useMemo<ToolContext>(
    () => ({
      instrument,
      catalog,
      currentPrice,
      onSelectInstrument: changeInstrument,
    }),
    [instrument, catalog, currentPrice, changeInstrument],
  );

  const chartPriceLines = useMemo<readonly PriceLine[]>(
    () => priceLines?.(toolContext) ?? [],
    [priceLines, toolContext],
  );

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
      {
        id: "watchlist",
        label: "Watchlist",
        content: (
          <WatchlistPanel
            ref={watchlistPanel}
            state={watchlists}
            catalog={catalog}
            instrument={instrument}
            onSelect={changeInstrument}
          />
        ),
      },
      // People chat with each other here; rooms are independent of the market on screen.
      { id: "chat", label: "Chat", content: <RoomsChat /> },
      ...(tools?.(toolContext) ?? []),
    ],
    [
      instrument,
      interval,
      label,
      account,
      tools,
      toolContext,
      watchlists,
      catalog,
      changeInstrument,
    ],
  );

  return (
    <main className={styles.workspace}>
      <Panes label="Terminal layout" className={styles.panes}>
        <ResizablePanel {...flexiblePane("chart")}>
          <div className={styles.chartColumn}>
            <MarketHeader
              catalog={catalog}
              instrument={instrument}
              onInstrumentChange={changeInstrument}
              interval={interval}
              onIntervalChange={setInterval}
              ticker={ticker}
              connection={market.connection}
              watchlistAction={
                <FavoriteMarket
                  state={watchlists}
                  panel={watchlistPanel}
                  instrument={instrument.id}
                  delisted={isDelisted(catalog, instrument.id)}
                />
              }
            />
            <section className={styles.chartPane} aria-label={`${label} chart`}>
              <Chart
                ref={chart}
                bars={market.bars}
                precision={instrument.price_decimals}
                label={`${label}, ${interval}`}
                onReachStart={market.loadOlder}
                priceLines={chartPriceLines}
                {...preferences}
              />
              <LoadingOverlay
                loading={market.status.kind === "loading"}
                label="Loading chart"
                sample={<ChartSample />}
              />
              {market.status.kind === "error" && (
                <div className={styles.chartOverlay}>
                  <RetryAlert
                    message={market.status.message}
                    onRetry={() => {
                      // The alert leaves as the chart loads again, so focus goes to the plot.
                      chart.current?.focus();
                      market.retry();
                    }}
                    className={styles.chartAlert}
                  />
                </div>
              )}
            </section>
          </div>
        </ResizablePanel>
        <ResizablePanel {...toolsPane.props} className={styles.toolsPane}>
          <SidePanel tabs={tabs} />
        </ResizablePanel>
      </Panes>
    </main>
  );
}

/** A failure the person can try again, such as market data that did not load. */
function RetryAlert({
  message,
  onRetry,
  loading,
  className,
}: {
  message: string;
  onRetry: () => void;
  loading?: boolean;
  className?: string;
}) {
  return (
    <Alert tone="danger" title={message} className={className}>
      <Button type="button" variant="secondary" size="sm" loading={loading} onClick={onRetry}>
        Try again
      </Button>
    </Alert>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.srOnly}>{TERMINAL_TITLE}</h1>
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
      <RetryAlert message={state.message} loading={state.loading} onRetry={() => void retry()} />
    </Shell>
  );
}
