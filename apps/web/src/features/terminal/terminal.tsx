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
import { LoadingOverlay } from "@/components/loading/loading";
import { flexiblePane, Panes, type PanesHandle, usePane } from "@/components/panes/panes";
import { consumeEraPrompt } from "@/lib/assistant-handoff";
import { DEFAULT_INTERVAL, isTerminalInterval, type TerminalInterval } from "@/lib/chart-interval";
import { focusFell } from "@/lib/focus";
import { findMarket, isDelisted, type MarketCatalog, marketName } from "@/lib/market-format";
import type { PaneState } from "@/lib/panes";
import { replayHref } from "@/lib/replay";
import { SITE } from "@/lib/site";
import { matchesMedia, PHONE_LAYOUT, REDUCED_MOTION } from "@/lib/use-media";
import { failureMessage } from "@/lib/web-client";
import { fetchInstruments } from "./api";
import { AssistantChat } from "./assistant-chat";
import { FavoriteMarket } from "./favorite-market";
import { TERMINAL_TITLE } from "./format";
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
  /** The tool panel's width and state, from its preference cookie. */
  initialTools: PaneState;
  /** More tool tabs after Era and Chat, such as Alerts. */
  tools?: (context: ToolContext) => PanelTab[];
};

/** The trading terminal: a chart of the selected market and a tabbed tool panel beside it. */
export function Terminal({
  account,
  catalog: serverCatalog,
  initialInstrument,
  initialInterval,
  initialTools,
  tools,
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
  focusChart,
}: {
  account: Account;
  /** Its delisted markets can be charted from their stored history, with nothing live. */
  catalog: MarketCatalog;
  initialInstrument: Instrument;
  initialInterval: TerminalInterval;
  initialTools: PaneState;
  tools: Props["tools"];
  /** The plot takes focus as the workspace appears, from a control that went with the page before. */
  focusChart: boolean;
}) {
  const [instrument, setInstrument] = useState(initialInstrument);
  const toolsPane = usePane("tools", initialTools);
  const panesRef = useRef<PanesHandle>(null);
  const toolsCollapsed = useRef(toolsPane.start.collapsed);
  const [activeTab, setActiveTab] = useState("assistant");
  const [queuedPrompt, setQueuedPrompt] = useState<string | null>(null);
  const [interval, setInterval] = useState(initialInterval);
  const chart = useRef<ChartHandle>(null);
  const chartSection = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusChart && focusFell()) chart.current?.focus();
  }, [focusChart]);
  // If another page (such as the Economic Calendar) staged a question for Era, open the tools
  // pane on the assistant tab and hand the prompt over after mount settles.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const prompt = consumeEraPrompt();
      if (!prompt) return;
      if (toolsCollapsed.current) panesRef.current?.toggle("tools");
      setActiveTab("assistant");
      setQueuedPrompt(prompt);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const market = useMarket(instrument.id, interval, chart, !isDelisted(catalog, instrument.id));
  const replayAt = useCallback(
    (seconds: number) => {
      window.location.assign(replayHref(instrument.id, seconds * 1000));
    },
    [instrument.id],
  );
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
  const selectFromChat = useCallback(
    (id: InstrumentId) => {
      changeInstrument(id);
      if (matchesMedia(PHONE_LAYOUT)) {
        chartSection.current?.scrollIntoView({
          behavior: matchesMedia(REDUCED_MOTION) ? "auto" : "smooth",
          block: "start",
        });
      }
    },
    [changeInstrument],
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
            queuedPrompt={queuedPrompt}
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
      // People chat with each other here; rooms are independent of the market on screen,
      // though clicking a pinged token switches the chart to that market.
      {
        id: "chat",
        label: "Chat",
        content: <RoomsChat catalog={catalog} onSelectInstrument={selectFromChat} />,
      },
      ...(tools?.({ instrument, currentPrice }) ?? []),
    ],
    [
      instrument,
      interval,
      label,
      account,
      queuedPrompt,
      tools,
      currentPrice,
      watchlists,
      catalog,
      changeInstrument,
      selectFromChat,
    ],
  );

  return (
    <main className={styles.workspace}>
      <Panes
        ref={panesRef}
        label="Terminal layout"
        className={styles.panes}
        onCollapsedChange={(id, collapsed) => {
          if (id === "tools") toolsCollapsed.current = collapsed;
        }}
      >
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
            <section ref={chartSection} className={styles.chartPane} aria-label={`${label} chart`}>
              <Chart
                ref={chart}
                onReplayAt={replayAt}
                bars={market.bars}
                precision={instrument.price_decimals}
                label={`${label}, ${interval}`}
                onReachStart={market.loadOlder}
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
          <SidePanel tabs={tabs} activeTab={activeTab} onTabChange={setActiveTab} />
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
