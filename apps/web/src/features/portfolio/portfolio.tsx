"use client";

import { API_LIMITS, type WalletId } from "@dexera/api-client";
import { type ReactNode, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent, useDrawerItem } from "@/components/arc/drawer/drawer";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Input } from "@/components/arc/input/input";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { SortableDataTable } from "@/components/arc/sortable-data-table/sortable-data-table";
import { Loading, LoadingSample } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { replayHref } from "@/lib/replay";
import { AssetPerformance } from "./asset-performance";
import { pnlTone } from "./colors";
import { EquityChange } from "./equity-change";
import { Exposure } from "./exposure";
import { Balances, Coverage } from "./holdings";
import {
  dateTime,
  dayLabel,
  fullDate,
  money,
  type Outcome,
  type Period,
  type PortfolioView,
  priceText,
  quantity,
  type Side,
  signedMoney,
  type Trade,
  type TradeHistory,
} from "./model";
import { PerformanceChart } from "./performance-chart";
import styles from "./portfolio.module.css";
import { PortfolioSample } from "./portfolio-sample";
import { PortfolioToolbar, periodLabel } from "./portfolio-toolbar";
import { TradeStatistics } from "./trade-analytics";
import { usePortfolio } from "./use-portfolio";
import controls from "./view-controls.module.css";

const SIDES = [
  { value: "all", label: "Both sides" },
  { value: "long", label: "Long" },
  { value: "short", label: "Short" },
];
const OUTCOMES = [
  { value: "all", label: "All results" },
  { value: "wins", label: "Wins" },
  { value: "losses", label: "Losses" },
];
/** What the page around the portfolio supplies: the wallets, and what stands in without figures. */
export type PortfolioProps = {
  /** Changes when a wallet was read, so the figures are read again. */
  revision: string;
  initialTrade?: Trade["replay"];
  /** The wallet shown; null for all. */
  wallet: WalletId | null;
  /** Still finding out which wallets there are. */
  waiting: boolean;
  /** A first read is going on, so the figures are on their way. */
  reading: boolean;
  /** In the title's row. */
  actions: ReactNode;
  /** Above the figures. */
  notice: ReactNode;
  /** In place of the figures when there are none. */
  empty: ReactNode;
};

export function Portfolio({
  initialTrade,
  revision,
  wallet,
  waiting,
  reading,
  actions,
  notice,
  empty,
}: PortfolioProps) {
  const [period, setPeriod] = useState<Period>(initialTrade ? "all" : "30d");
  // The short display ID narrows the history search. The drawer matches the full wallet and trade number.
  const [query, setQuery] = useState(
    initialTrade ? `${initialTrade.wallet.slice(0, 8)}-${initialTrade.number}` : "",
  );
  const [side, setSide] = useState<"all" | Side>("all");
  const [outcome, setOutcome] = useState<Outcome>("all");
  const source = usePortfolio(
    { period, search: query, side, outcome },
    wallet,
    waiting ? null : revision,
  );
  const { retry } = source;
  return (
    <main className={styles.page} data-portfolio-observed-at={source.view?.observedAtMs}>
      <header className={styles.titleRow}>
        <h1>Portfolio</h1>
        {source.view?.source === "simulated" && (
          <Badge size="sm" tone="warning">
            Simulated Hyperliquid
          </Badge>
        )}
        {actions}
      </header>
      <Loading
        loading={waiting || (!source.loaded && source.status === "loading")}
        label="Loading portfolio"
        sample={<PortfolioSample />}
      >
        {() => (
          <div className={styles.body}>
            {!source.loaded && source.status === "error" ? (
              <Alert tone="warning" title="Portfolio unavailable">
                <Button variant="secondary" onClick={retry}>
                  Retry loading
                </Button>
              </Alert>
            ) : !source.history || (!source.view && !source.history.included) ? (
              <section
                aria-labelledby="empty-portfolio"
                className={reading ? undefined : styles.empty}
              >
                <h2 id="empty-portfolio" className={styles.srOnly}>
                  Portfolio overview
                </h2>
                {empty}
                {reading && <LoadingSample label="Reading wallets" sample={<PortfolioSample />} />}
              </section>
            ) : (
              <>
                {notice}
                <PortfolioData
                  initialTrade={initialTrade}
                  view={source.view}
                  trades={source.history}
                  status={source.status}
                  retry={retry}
                  period={period}
                  setPeriod={setPeriod}
                  query={query}
                  setQuery={setQuery}
                  side={side}
                  setSide={setSide}
                  outcome={outcome}
                  setOutcome={setOutcome}
                  setOffset={source.setOffset}
                />
              </>
            )}
          </div>
        )}
      </Loading>
    </main>
  );
}

function PortfolioData({
  initialTrade,
  view,
  trades,
  status,
  retry,
  period,
  setPeriod,
  query,
  setQuery,
  side,
  setSide,
  outcome,
  setOutcome,
  setOffset,
}: {
  initialTrade?: Trade["replay"];
  view: PortfolioView | null;
  trades: TradeHistory;
  status: ReturnType<typeof usePortfolio>["status"];
  retry: () => void;
  period: Period;
  setPeriod: (value: Period) => void;
  query: string;
  setQuery: (value: string) => void;
  side: "all" | Side;
  setSide: (value: "all" | Side) => void;
  outcome: Outcome;
  setOutcome: (value: Outcome) => void;
  setOffset: (offset: number) => void;
}) {
  const search = useRef<HTMLInputElement>(null);
  const history = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState<Trade | null>(
    () =>
      trades.filtered.find(
        (t) =>
          initialTrade &&
          t.replay.wallet === initialTrade.wallet &&
          t.replay.number === initialTrade.number,
      ) ?? null,
  );
  const trigger = useRef<HTMLButtonElement | null>(null);
  const detail = useDrawerItem(selected);
  const filtered = trades.filtered;
  const activeFilters = Boolean(query || side !== "all" || outcome !== "all");
  const clearFilters = () => {
    setQuery("");
    setSide("all");
    setOutcome("all");
  };
  const range = view ? `${fullDate(view.start.date)} to ${fullDate(view.current.date)}. ` : "";
  return (
    <>
      <PortfolioToolbar
        view={view}
        shownPeriod={trades.period}
        period={period}
        setPeriod={setPeriod}
        status={status}
        retry={retry}
      />
      <p role="status" className={styles.srOnly}>
        {range}
        {trades.closedCount} closed trades. Portfolio loaded.
      </p>
      {view ? (
        <>
          <div id="portfolio-overview" tabIndex={-1} className={styles.anchor}>
            <PerformanceChart view={view} />
          </div>
          <div
            id="portfolio-positions"
            tabIndex={-1}
            className={`${styles.holdings} ${styles.anchor}`}
          >
            <section aria-labelledby="positions-heading" className={styles.section}>
              <div className={styles.sectionHeader}>
                <h2 id="positions-heading">
                  Open positions <span className={styles.count}>{view.positions.length}</span>
                </h2>
              </div>
              {view.positions.length ? (
                <SortableDataTable
                  rows={view.positions}
                  rowKey="id"
                  caption="Open positions"
                  itemName={{ one: "position", other: "positions" }}
                  columns={[
                    {
                      key: "asset",
                      label: "Asset",
                      render: (_, row) => <AssetName asset={row.asset} />,
                    },
                    {
                      key: "unrealizedCents",
                      label: "Unrealized P&L",
                      render: (_, row) => (
                        <span data-pnl={pnlTone(row.unrealizedCents)}>
                          {signedMoney(row.unrealizedCents)}
                        </span>
                      ),
                    },
                    {
                      key: "side",
                      label: "Side",
                      render: (_, row) => (
                        <span data-side={row.side}>{row.side === "long" ? "Long" : "Short"}</span>
                      ),
                    },
                    {
                      key: "quantityMicros",
                      label: "Size",
                      render: (_, row) => (
                        <>
                          <span className={styles.mobileLabel}>Size </span>
                          {quantity(row.quantityMicros)} {row.asset}
                        </>
                      ),
                    },
                    {
                      key: "entryPriceCents",
                      label: "Entry price",
                      render: (_, row) => (
                        <>
                          <span className={styles.mobileLabel}>Entry </span>
                          {row.entryPriceCents === null
                            ? "Unknown"
                            : priceText(row.entryPriceCents)}
                        </>
                      ),
                    },
                    {
                      key: "markPriceCents",
                      label: "Mark price",
                      render: (_, row) => (
                        <>
                          <span className={styles.mobileLabel}>Mark </span>
                          {priceText(row.markPriceCents)}
                        </>
                      ),
                    },
                  ]}
                />
              ) : (
                <EmptyState title="No open positions" description="" />
              )}
            </section>
            <Exposure view={view} />
          </div>
          {view.wallets.balances.length > 0 && <Balances wallets={view.wallets} />}
          <section
            id="portfolio-analysis"
            tabIndex={-1}
            aria-labelledby="analysis-heading"
            className={`${styles.analysis} ${styles.anchor}`}
          >
            <div className={styles.sectionHeader}>
              <h2 id="analysis-heading">Trading analysis</h2>
            </div>
            <TradeStatistics view={view} />
            <EquityChange view={view} />
            {view.stats && view.current.realizedCents !== null && (
              <AssetPerformance
                view={view}
                onFilter={(asset) => {
                  setQuery(asset);
                  setSide("all");
                  setOutcome("all");
                  history.current?.scrollIntoView({ block: "start", behavior: "instant" });
                  search.current?.focus({ preventScroll: true });
                }}
              />
            )}
          </section>
        </>
      ) : (
        <div id="portfolio-analysis">
          <TradeStatistics view={trades} />
        </div>
      )}
      <section
        ref={history}
        id="portfolio-history"
        tabIndex={-1}
        aria-labelledby="history-heading"
        className={`${styles.section} ${styles.anchor}`}
      >
        <div className={styles.sectionHeader}>
          <h2 id="history-heading">Trade history</h2>
          <p className={styles.caption}>{periodLabel(trades.period)}</p>
        </div>
        <div className={styles.filters}>
          <div className={styles.search}>
            <Input
              ref={search}
              label="Search trades"
              hideLabel
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search asset or trade ID"
              maxLength={API_LIMITS.portfolio_search_chars}
              type="search"
            />
          </div>
          <SegmentedControl
            className={controls.segmented}
            label="Trade side"
            options={SIDES}
            value={side}
            onValueChange={(value) => setSide(value as "all" | Side)}
          />
          <SegmentedControl
            className={controls.segmented}
            label="Trade result"
            options={OUTCOMES}
            value={outcome}
            onValueChange={(value) => setOutcome(value as Outcome)}
          />
          {activeFilters && (
            <Button variant="ghost" onClick={clearFilters}>
              Clear filters
            </Button>
          )}
        </div>
        <p role="status" className={styles.caption}>
          {trades.matchingCount} of {trades.closedCount} trades · Net P&L{" "}
          {signedMoney(trades.filteredNetCents)}
        </p>
        {filtered.length ? (
          <SortableDataTable
            rows={filtered}
            rowKey="id"
            caption="Closed trades"
            itemName={{ one: "trade", other: "trades" }}
            defaultSort={{ key: "closedAt", direction: "desc" }}
            columns={[
              {
                key: "asset",
                label: "Trade",
                render: (_, row) => (
                  <button
                    type="button"
                    className={styles.tradeButton}
                    aria-label={`View ${row.asset} trade ${row.id}`}
                    onClick={(event) => {
                      trigger.current = event.currentTarget;
                      setSelected(row);
                    }}
                  >
                    <AssetName asset={row.asset} />
                    <span className={styles.tradeId}>
                      {row.liquidated ? `${row.id} · Liquidated` : row.id}
                    </span>
                  </button>
                ),
              },
              {
                key: "netCents",
                label: "Net result",
                render: (_, row) =>
                  row.netCents === null ? (
                    <span>Unknown</span>
                  ) : (
                    <span data-pnl={pnlTone(row.netCents)}>{signedMoney(row.netCents)}</span>
                  ),
              },
              {
                key: "closedAt",
                label: "Closed",
                render: (_, row) => (
                  <>
                    <span className={styles.mobileLabel}>Closed </span>
                    {dayLabel(row.closedAt)}
                  </>
                ),
              },
              {
                key: "side",
                label: "Side",
                render: (_, row) => (
                  <span data-side={row.side}>{row.side === "long" ? "Long" : "Short"}</span>
                ),
              },
              {
                key: "quantityMicros",
                label: "Size",
                render: (_, row) => (
                  <>
                    <span className={styles.mobileLabel}>Size </span>
                    {quantity(row.quantityMicros)} {row.asset}
                  </>
                ),
              },
              {
                key: "feesCents",
                label: "Fees",
                render: (_, row) => (
                  <>
                    <span className={styles.mobileLabel}>Fees </span>
                    {row.feesCents === null ? "Unknown" : money(row.feesCents)}
                  </>
                ),
              },
            ]}
          />
        ) : (
          <EmptyState
            title={trades.closedCount ? "No matching trades" : "No closed trades in this period"}
            description=""
            action={
              <Button
                variant="secondary"
                onClick={
                  trades.closedCount
                    ? clearFilters
                    : () => {
                        clearFilters();
                        setPeriod("all");
                      }
                }
              >
                {trades.closedCount ? "Clear filters" : "View all history"}
              </Button>
            }
          />
        )}
        {trades.matchingCount > API_LIMITS.portfolio_trades && (
          <nav className={styles.filters} aria-label="Trade history pages">
            <Button
              variant="secondary"
              disabled={status === "loading" || trades.offset === 0}
              onClick={() => setOffset(Math.max(0, trades.offset - API_LIMITS.portfolio_trades))}
            >
              Previous
            </Button>
            <span>
              {trades.offset + 1}–{trades.offset + filtered.length} of {trades.matchingCount}
            </span>
            <Button
              variant="secondary"
              disabled={
                status === "loading" || trades.offset + filtered.length >= trades.matchingCount
              }
              onClick={() => setOffset(trades.offset + API_LIMITS.portfolio_trades)}
            >
              Next
            </Button>
          </nav>
        )}
      </section>
      {view && <Coverage view={view} />}
      <Drawer
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DrawerContent
          className={styles.tradeDrawer}
          title={detail ? `${detail.asset} ${detail.side} trade` : "Trade detail"}
          description={detail ? `${detail.id} · USD perpetual` : undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (trigger.current ?? search.current)?.focus();
          }}
        >
          {detail && (
            <>
              <TradeDetail trade={detail} />
              {detail.openedAt ? (
                <a
                  className={styles.replayLink}
                  href={replayHref(
                    `${detail.asset}-PERP`,
                    Date.parse(detail.openedAt),
                    detail.replay.wallet,
                    detail.replay.number,
                  )}
                >
                  Replay this trade
                </a>
              ) : (
                <p>Opening execution unavailable</p>
              )}
            </>
          )}
        </DrawerContent>
      </Drawer>
    </>
  );
}

function AssetName({ asset }: { asset: string }) {
  return (
    <span className={styles.asset}>
      {/* Only perpetuals are followed as positions and trades. */}
      <MarketLogo market={`${asset}-PERP`} size={24} />
      <span>{asset}</span>
    </span>
  );
}

function TradeDetail({ trade }: { trade: Trade }) {
  return (
    <div className={styles.detail}>
      <div>
        <h3>Net result</h3>
        <p className={styles.detailResult} data-pnl={pnlTone(trade.netCents)}>
          {trade.netCents === null ? "Unknown" : signedMoney(trade.netCents)}
        </p>
        {trade.netCents === null && (
          <p className={styles.caption}>Part of it couldn't be read. Not counted in statistics.</p>
        )}
      </div>
      <dl className={styles.detailList}>
        <div>
          <dt>Side</dt>
          <dd data-side={trade.side}>{trade.side === "long" ? "Long" : "Short"}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>
            {quantity(trade.quantityMicros)} {trade.asset}
          </dd>
        </div>
        <div>
          <dt>Opened</dt>
          <dd>{trade.openedAt === null ? "Unknown" : dateTime(trade.openedAt)}</dd>
        </div>
        <div>
          <dt>Closed</dt>
          <dd>{dateTime(trade.closedAt)}</dd>
        </div>
        <div>
          <dt>Entry price</dt>
          <dd>{trade.entryPriceCents === null ? "Unknown" : priceText(trade.entryPriceCents)}</dd>
        </div>
        <div>
          <dt>Exit price</dt>
          <dd>{priceText(trade.exitPriceCents)}</dd>
        </div>
        <div>
          <dt>Gross P&L</dt>
          <dd data-pnl={pnlTone(trade.grossCents)}>
            {trade.grossCents === null ? "Unknown" : signedMoney(trade.grossCents)}
          </dd>
        </div>
        <div>
          <dt>Total fees</dt>
          <dd data-tone={trade.feesCents && trade.feesCents > 0 ? "cost" : undefined}>
            {trade.feesCents === null ? "Unknown" : money(trade.feesCents)}
          </dd>
        </div>
        <div>
          <dt>Funding</dt>
          <dd data-pnl={pnlTone(trade.fundingCents)}>
            {trade.fundingCents === null ? "Unknown" : signedMoney(trade.fundingCents)}
          </dd>
        </div>
        {trade.liquidated && (
          <div>
            <dt>Closed by</dt>
            <dd>Liquidation</dd>
          </div>
        )}
        <div>
          <dt>Net result</dt>
          <dd data-pnl={pnlTone(trade.netCents)}>
            {trade.netCents === null ? "Unknown" : signedMoney(trade.netCents)}
          </dd>
        </div>
      </dl>
    </div>
  );
}
