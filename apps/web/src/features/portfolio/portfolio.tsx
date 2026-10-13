"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent, useDrawerItem } from "@/components/arc/drawer/drawer";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Input } from "@/components/arc/input/input";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { SortableDataTable } from "@/components/arc/sortable-data-table/sortable-data-table";
import { AssetPerformance } from "./asset-performance";
import { previousAssetResults } from "./asset-performance-data";
import { pnlTone } from "./colors";
import { EquityChange } from "./equity-change";
import {
  type DemoPortfolio,
  type DemoTrade,
  dayLabel,
  filterTrades,
  grossPnl,
  money,
  netPnl,
  type Outcome,
  type Period,
  portfolioView,
  quantity,
  type Side,
  signedMoney,
  tradeFees,
} from "./model";
import { previousPerformance } from "./performance";
import { PerformanceChart } from "./performance-chart";
import styles from "./portfolio.module.css";
import { loadPortfolioDemo } from "./source";
import { Exposure, TradeStatistics } from "./trade-analytics";
import controls from "./view-controls.module.css";

const PERIODS = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "all", label: "All time" },
];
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
type SourceState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; data: DemoPortfolio };

export function Portfolio() {
  const [source, setSource] = useState<SourceState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    loadPortfolioDemo(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setSource({ status: "ready", data });
      },
      () => {
        if (!controller.signal.aborted) setSource({ status: "error" });
      },
    );
    return () => controller.abort();
  }, [attempt]);
  const retry = () => {
    setSource({ status: "loading" });
    setAttempt((value) => value + 1);
  };
  return (
    <main className={styles.page}>
      <header className={styles.titleRow}>
        <h1>Portfolio</h1>
      </header>
      {source.status === "loading" ? (
        <PortfolioLoading />
      ) : source.status === "error" ? (
        <Alert tone="warning" title="Portfolio unavailable">
          <Button variant="secondary" onClick={retry}>
            Retry loading
          </Button>
        </Alert>
      ) : source.data.points.length === 0 ? (
        <section aria-labelledby="empty-portfolio">
          <h2 id="empty-portfolio" className={styles.srOnly}>
            Portfolio overview
          </h2>
          <EmptyState
            title="No portfolio records yet"
            description="Reload to check for records."
            action={
              <Button variant="secondary" onClick={retry}>
                Reload portfolio
              </Button>
            }
          />
        </section>
      ) : (
        <PortfolioData data={source.data} />
      )}
    </main>
  );
}

function PortfolioLoading() {
  return (
    <section aria-label="Loading portfolio" aria-busy="true" className={styles.loading}>
      <p role="status">Loading portfolio…</p>
      <Skeleton lines={1} label="Loading portfolio period" />
      <Skeleton lines={8} label="Loading performance chart" />
      <Skeleton lines={5} label="Loading positions and trades" />
    </section>
  );
}

function PortfolioData({ data }: { data: DemoPortfolio }) {
  const [period, setPeriod] = useState<Period>("30d");
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [side, setSide] = useState<"all" | Side>("all");
  const [outcome, setOutcome] = useState<Outcome>("all");
  const [selected, setSelected] = useState<DemoTrade | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const detail = useDrawerItem(selected);
  const view = useMemo(() => portfolioView(data, period)!, [data, period]);
  const previous = useMemo(() => previousPerformance(data, period), [data, period]);
  const previousAssets = useMemo(() => previousAssetResults(data, period), [data, period]);
  const filtered = filterTrades(view.closed, query, side, outcome);
  const activeFilters = Boolean(query || side !== "all" || outcome !== "all");
  const clearFilters = () => {
    setQuery("");
    setSide("all");
    setOutcome("all");
  };
  const range = `${dayLabel(view.start.date)} to ${dayLabel(view.current.date)}, 2026`;
  return (
    <>
      <div className={styles.periodRow}>
        <p>{range} · USD</p>
        <SegmentedControl
          className={controls.segmented}
          options={PERIODS}
          value={period}
          onValueChange={(value) => setPeriod(value as Period)}
          label="Performance period"
        />
      </div>
      <p role="status" className={styles.srOnly}>
        {range}. {view.closed.length} closed trades. Portfolio loaded.
      </p>
      <div className={styles.performance}>
        <PerformanceChart view={view} previous={previous} />
        <TradeStatistics view={view} />
      </div>
      <EquityChange
        data={data}
        view={view}
        onOpenTrade={(trade, element) => {
          trigger.current = element;
          setSelected(trade);
        }}
      />
      <AssetPerformance
        view={view}
        previous={previousAssets}
        onFilter={(asset) => {
          setQuery(asset);
          setSide("all");
          setOutcome("all");
          search.current?.focus();
        }}
      />
      <Exposure view={view} />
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
              { key: "asset", label: "Asset", render: (_, row) => <AssetName asset={row.asset} /> },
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
                    {money(row.entryPriceCents)}
                  </>
                ),
              },
              {
                key: "markPriceCents",
                label: "Mark price",
                render: (_, row) => (
                  <>
                    <span className={styles.mobileLabel}>Mark </span>
                    {money(row.markPriceCents)}
                  </>
                ),
              },
            ]}
          />
        ) : (
          <EmptyState title="No open positions" description="" />
        )}
      </section>
      <section aria-labelledby="history-heading" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 id="history-heading">Trade history</h2>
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
          {filtered.length} of {view.closed.length} trades · Net P&L{" "}
          {signedMoney(filtered.reduce((sum, trade) => sum + netPnl(trade), 0))}
        </p>
        {filtered.length ? (
          <SortableDataTable
            rows={filtered.map((trade) => ({
              ...trade,
              result: netPnl(trade),
              closedDate: trade.exit!.date,
              fees: tradeFees(trade),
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
                    <span className={styles.tradeId}>{row.id}</span>
                  </button>
                ),
              },
              {
                key: "result",
                label: "Net result",
                render: (_, row) => (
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
                    {money(row.fees)}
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
          {detail && <TradeDetail trade={detail} />}
        </DrawerContent>
      </Drawer>
    </>
  );
}

function AssetName({ asset }: { asset: string }) {
  return (
    <span className={styles.asset}>
      <img src={`/assets/markets/${asset.toLowerCase()}.svg`} alt="" width={24} height={24} />
      <span>{asset}</span>
    </span>
  );
}

function TradeDetail({ trade }: { trade: DemoTrade }) {
  if (!trade.exit) return null;
  return (
    <div className={styles.detail}>
      <div>
        <h3>Net result</h3>
        <p className={styles.detailResult} data-pnl={pnlTone(netPnl(trade))}>
          {signedMoney(netPnl(trade))}
        </p>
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
          <dd>{dayLabel(trade.entryDate)}, 2026 · 00:00 UTC</dd>
        </div>
        <div>
          <dt>Closed</dt>
          <dd>{dayLabel(trade.exit.date)}, 2026 · 00:00 UTC</dd>
        </div>
        <div>
          <dt>Entry price</dt>
          <dd>{money(trade.entryPriceCents)}</dd>
        </div>
        <div>
          <dt>Exit price</dt>
          <dd>{money(trade.exit.priceCents)}</dd>
        </div>
        <div>
          <dt>Gross P&L</dt>
          <dd data-pnl={pnlTone(grossPnl(trade, trade.exit.priceCents))}>
            {signedMoney(grossPnl(trade, trade.exit.priceCents))}
          </dd>
        </div>
        <div>
          <dt>Entry fee</dt>
          <dd data-tone={trade.entryFeeCents ? "cost" : undefined}>{money(trade.entryFeeCents)}</dd>
        </div>
        <div>
          <dt>Exit fee</dt>
          <dd data-tone={trade.exit.feeCents ? "cost" : undefined}>{money(trade.exit.feeCents)}</dd>
        </div>
        <div>
          <dt>Total fees</dt>
          <dd data-tone={tradeFees(trade) ? "cost" : undefined}>{money(tradeFees(trade))}</dd>
        </div>
        <div>
          <dt>Net result</dt>
          <dd data-pnl={pnlTone(netPnl(trade))}>{signedMoney(netPnl(trade))}</dd>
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
