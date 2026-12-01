"use client";

import type { WalletId } from "@dexera/api-client";
import { type ReactNode, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent, useDrawerItem } from "@/components/arc/drawer/drawer";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Input } from "@/components/arc/input/input";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { SortableDataTable } from "@/components/arc/sortable-data-table/sortable-data-table";
import { Loading } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { AssetPerformance } from "./asset-performance";
import { pnlTone } from "./colors";
import { EquityChange } from "./equity-change";
import { Exposure } from "./exposure";
import { Holdings } from "./holdings";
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
  /** The wallet shown; null for all. */
  wallet: WalletId | null;
  /** Still finding out which wallets there are. */
  waiting: boolean;
  /** In the title's row. */
  actions: ReactNode;
  /** Above the figures. `demo` when they are the local demo, `simulated` when a
   *  pretend Hyperliquid was read. */
  notice: (data: { demo: boolean; simulated: boolean }) => ReactNode;
  /** In place of the figures when there are none. */
  empty: ReactNode;
};

export function Portfolio({ revision, wallet, waiting, actions, notice, empty }: PortfolioProps) {
  const [period, setPeriod] = useState<Period>("30d");
  const [query, setQuery] = useState("");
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
        {source.view?.demo && (
          <Badge size="sm" tone="warning">
            Demo data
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
            ) : !source.view ? (
              <section aria-labelledby="empty-portfolio">
                <h2 id="empty-portfolio" className={styles.srOnly}>
                  Portfolio overview
                </h2>
                {empty}
              </section>
            ) : (
              <>
                {!source.view.demo && notice(shown(source.view))}
                <PortfolioData
                  demo={source.view.demo ? notice(shown(source.view)) : null}
                  view={source.view}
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
                />
              </>
            )}
          </div>
        )}
      </Loading>
    </main>
  );
}

const shown = (view: PortfolioView) => ({
  demo: view.demo,
  simulated: view.prices.source === "simulated",
});

function PortfolioData({
  demo,
  view,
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
}: {
  /** Says it is the demo, below the first chart: above, it would move the page as it loads. */
  demo: ReactNode;
  view: PortfolioView;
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
}) {
  const search = useRef<HTMLInputElement>(null);
  const history = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState<Trade | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const detail = useDrawerItem(selected);
  const filtered = view.filtered;
  const activeFilters = Boolean(query || side !== "all" || outcome !== "all");
  const clearFilters = () => {
    setQuery("");
    setSide("all");
    setOutcome("all");
  };
  const range = `${fullDate(view.start.date)} to ${fullDate(view.current.date)}`;
  return (
    <>
      <PortfolioToolbar
        view={view}
        period={period}
        setPeriod={setPeriod}
        status={status}
        retry={retry}
      />
      <p role="status" className={styles.srOnly}>
        {range}. {view.closed.length} closed trades. Portfolio loaded.
      </p>
      <div id="portfolio-overview" tabIndex={-1} className={styles.anchor}>
        <PerformanceChart view={view} previous={view.previous} />
        {demo}
      </div>
      <div id="portfolio-positions" tabIndex={-1} className={`${styles.holdings} ${styles.anchor}`}>
        <section aria-labelledby="positions-heading" className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2 id="positions-heading">
              Open positions <span className={styles.count}>{view.positions.length}</span>
            </h2>
            <p className={styles.caption}>Current snapshot · All dates</p>
          </div>
          {view.positions.length ? (
            <SortableDataTable
              rows={view.positions.map((row) => ({
                ...row,
                entryPriceCents: row.entryPriceCents ?? null,
              }))}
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
                      {row.entryPriceCents === null ? "Unknown" : priceText(row.entryPriceCents)}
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
      {view.wallets && <Holdings wallets={view.wallets} view={view} />}
      <section
        id="portfolio-analysis"
        tabIndex={-1}
        aria-labelledby="analysis-heading"
        className={`${styles.analysis} ${styles.anchor}`}
      >
        <div className={styles.sectionHeader}>
          <h2 id="analysis-heading">Trading analysis</h2>
          <p className={styles.caption}>
            {periodLabel(view.period)} · Closed trades and equity changes
          </p>
        </div>
        <TradeStatistics view={view} />
        <EquityChange
          view={view}
          onOpenTrade={(trade, element) => {
            trigger.current = element;
            setSelected(trade);
          }}
        />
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
      <section
        ref={history}
        id="portfolio-history"
        tabIndex={-1}
        aria-labelledby="history-heading"
        className={`${styles.section} ${styles.anchor}`}
      >
        <div className={styles.sectionHeader}>
          <h2 id="history-heading">Trade history</h2>
          <p className={styles.caption}>
            {periodLabel(view.period)} · Filters apply only to history
          </p>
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
              maxLength={100}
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
          {filtered.length} of {view.closed.length} trades
          {view.wallets?.tradesCut ? " (the newest)" : ""} · Net P&L{" "}
          {signedMoney(view.filteredNetCents)}
        </p>
        {filtered.length ? (
          <SortableDataTable
            rows={filtered.map((trade) => ({
              ...trade,
              result: trade.netCents,
              closedDate: trade.exit!.date,
              fees: trade.feesCents,
            }))}
            rowKey="id"
            caption="Closed trades"
            itemName={{ one: "trade", other: "trades" }}
            defaultSort={{ key: "closedDate", direction: "desc" }}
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
                key: "result",
                label: "Net result",
                render: (_, row) =>
                  row.result === null ? (
                    <span>Unknown</span>
                  ) : (
                    <span data-pnl={pnlTone(row.result)}>{signedMoney(row.result)}</span>
                  ),
              },
              {
                key: "closedDate",
                label: "Closed",
                render: (_, row) => (
                  <>
                    <span className={styles.mobileLabel}>Closed </span>
                    {dayLabel(row.closedDate)}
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
                key: "fees",
                label: "Fees",
                render: (_, row) => (
                  <>
                    <span className={styles.mobileLabel}>Fees </span>
                    {row.fees === null ? "Unknown" : money(row.fees)}
                  </>
                ),
              },
            ]}
          />
        ) : (
          <EmptyState
            title={view.closed.length ? "No matching trades" : "No closed trades in this period"}
            description={
              view.closed.length
                ? "Try a different asset, side or result to find a trade."
                : "Choose a longer period."
            }
            action={
              <Button
                variant="secondary"
                onClick={
                  view.closed.length
                    ? clearFilters
                    : () => {
                        clearFilters();
                        setPeriod("all");
                      }
                }
              >
                {view.closed.length ? "Clear filters" : "View all history"}
              </Button>
            }
          />
        )}
      </section>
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
            trigger.current?.focus();
          }}
        >
          {detail && <TradeDetail trade={detail} demo={view.demo} />}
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

function TradeDetail({ trade, demo }: { trade: Trade; demo: boolean }) {
  if (!trade.exit) return null;
  return (
    <div className={styles.detail}>
      <div>
        <h3>Net result</h3>
        <p className={styles.detailResult} data-pnl={pnlTone(trade.netCents)}>
          {trade.netCents === null ? "Unknown" : signedMoney(trade.netCents)}
        </p>
        {trade.netCents === null && (
          <p className={styles.caption}>
            It was opened before the history that could be read, or a cost of it has no dollar
            value. It counts in no statistic.
          </p>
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
          <dd>{trade.entryDate === null ? "Unknown" : dateTime(trade.entryDate)}</dd>
        </div>
        <div>
          <dt>Closed</dt>
          <dd>{dateTime(trade.exit.date)}</dd>
        </div>
        <div>
          <dt>Entry price</dt>
          <dd>{trade.entryPriceCents === null ? "Unknown" : priceText(trade.entryPriceCents)}</dd>
        </div>
        <div>
          <dt>Exit price</dt>
          <dd>{priceText(trade.exit.priceCents)}</dd>
        </div>
        <div>
          <dt>Gross P&L</dt>
          <dd data-pnl={pnlTone(trade.grossCents)}>
            {trade.grossCents === null ? "Unknown" : signedMoney(trade.grossCents)}
          </dd>
        </div>
        {trade.entryFeeCents !== null && (
          <div>
            <dt>Entry fee</dt>
            <dd data-tone={trade.entryFeeCents ? "cost" : undefined}>
              {money(trade.entryFeeCents)}
            </dd>
          </div>
        )}
        {trade.exit.feeCents !== null && (
          <div>
            <dt>Exit fee</dt>
            <dd data-tone={trade.exit.feeCents ? "cost" : undefined}>
              {money(trade.exit.feeCents)}
            </dd>
          </div>
        )}
        <div>
          <dt>Total fees</dt>
          <dd data-tone={trade.feesCents && trade.feesCents > 0 ? "cost" : undefined}>
            {trade.feesCents === null ? "Unknown" : money(trade.feesCents)}
          </dd>
        </div>
        {!demo && (
          <div>
            <dt>Funding</dt>
            <dd data-pnl={pnlTone(trade.fundingCents)}>
              {trade.fundingCents === null ? "Unknown" : signedMoney(trade.fundingCents)}
            </dd>
          </div>
        )}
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
      {trade.note && (
        <section>
          <h3>Trade note</h3>
          <p>{trade.note}</p>
        </section>
      )}
    </div>
  );
}
