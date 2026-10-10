"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent, useDrawerItem } from "@/components/arc/drawer/drawer";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Input } from "@/components/arc/input/input";
import { LineChart } from "@/components/arc/line-chart/line-chart";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { SortableDataTable } from "@/components/arc/sortable-data-table/sortable-data-table";
import { MetricOverview } from "./metric-overview";
import {
  compactMoney,
  type DemoPortfolio,
  type DemoTrade,
  dayLabel,
  filterTrades,
  grossPnl,
  money,
  netPnl,
  type Outcome,
  type Period,
  percent,
  portfolioView,
  quantity,
  type Side,
  signedMoney,
  tradeFees,
} from "./model";
import styles from "./portfolio.module.css";
import { loadPortfolioDemo } from "./source";
import { AssetPerformance, Exposure, PnlBreakdown, TradeStatistics } from "./trade-analytics";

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
const CHARTS = [
  { value: "equity", label: "Equity" },
  { value: "realized", label: "Realized" },
  { value: "unrealized", label: "Unrealized" },
  { value: "drawdown", label: "Drawdown" },
];
type ChartMetric = "equity" | "realized" | "unrealized" | "drawdown";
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
      <div className={styles.metrics}>
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} lines={3} label="Loading portfolio metric" />
        ))}
      </div>
      <Skeleton lines={8} label="Loading performance chart" />
      <Skeleton lines={5} label="Loading positions and trades" />
    </section>
  );
}

function PortfolioData({ data }: { data: DemoPortfolio }) {
  const [period, setPeriod] = useState<Period>("30d");
  const [chart, setChart] = useState<ChartMetric>("equity");
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [side, setSide] = useState<"all" | Side>("all");
  const [outcome, setOutcome] = useState<Outcome>("all");
  const [selected, setSelected] = useState<DemoTrade | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const detail = useDrawerItem(selected);
  const view = useMemo(() => portfolioView(data, period)!, [data, period]);
  const filtered = filterTrades(view.closed, query, side, outcome);
  const activeFilters = Boolean(query || side !== "all" || outcome !== "all");
  const clearFilters = () => {
    setQuery("");
    setSide("all");
    setOutcome("all");
  };
  const drawdown = chart === "drawdown";
  const chartLabel = {
    equity: "Equity",
    realized: "Realized P&L",
    unrealized: "Unrealized P&L",
    drawdown: "Drawdown",
  }[chart];
  const chartValue = {
    equity: signedMoney(view.changeCents),
    realized: signedMoney(view.realizedCents),
    unrealized: signedMoney(view.current.unrealizedCents),
    drawdown: percent(view.curve.at(-1)!.drawdownPct),
  }[chart];
  const chartData = useMemo(
    () =>
      view.curve.map((point) => ({
        key: point.date,
        label: `${dayLabel(point.date)}, 2026 · UTC`,
        axisLabel: dayLabel(point.date),
        values: {
          equity: point.equityCents,
          realized: point.realizedCents - view.start.realizedCents,
          unrealized: point.unrealizedCents,
          drawdown: point.drawdownPct,
        },
      })),
    [view],
  );
  const range = `${dayLabel(view.start.date)} to ${dayLabel(view.current.date)}, 2026`;
  return (
    <>
      <div className={styles.periodRow}>
        <div>
          <h2>Overview</h2>
          <p>{range} · USD</p>
        </div>
        <SegmentedControl
          options={PERIODS}
          value={period}
          onValueChange={(value) => setPeriod(value as Period)}
          label="Performance period"
        />
      </div>
      <p role="status" className={styles.srOnly}>
        {range}. {view.closed.length} closed trades. Portfolio loaded.
      </p>
      <MetricOverview view={view} />
      <div className={styles.performance}>
        <section className={styles.chartPanel} aria-labelledby="performance-heading">
          <div className={styles.sectionHeader}>
            <h2 id="performance-heading">Performance</h2>
            <SegmentedControl
              options={CHARTS}
              value={chart}
              onValueChange={(value) => setChart(value as ChartMetric)}
              label="Chart metric"
            />
          </div>
          <p className={styles.change} data-testid="period-change">
            {chartValue}{" "}
            {chart === "equity" && (
              <span>
                {view.changePct > 0 ? "+" : ""}
                {percent(view.changePct)}
              </span>
            )}
          </p>
          <LineChart
            data={chartData}
            series={[
              {
                key: chart,
                label: chartLabel,
                color: "var(--foreground)",
                area: true,
              },
            ]}
            label={`Portfolio ${chartLabel.toLowerCase()}`}
            height={240}
            includeZero={chart !== "equity"}
            curve="linear"
            legend={false}
            formatValue={drawdown ? percent : money}
            formatTick={drawdown ? (value) => `${value.toFixed(1)}%` : compactMoney}
          />
          <dl className={styles.drawdown}>
            <div>
              <dt>Current drawdown</dt>
              <dd>{percent(view.curve.at(-1)!.drawdownPct)}</dd>
            </div>
            <div>
              <dt>Max drawdown</dt>
              <dd>{percent(view.maxDrawdownPct)}</dd>
            </div>
          </dl>
        </section>
        <TradeStatistics view={view} />
      </div>
      <PnlBreakdown
        view={view}
        onOpenTrade={(trade, element) => {
          trigger.current = element;
          setSelected(trade);
        }}
      />
      <AssetPerformance
        view={view}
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
                render: (_, row) => signedMoney(row.unrealizedCents),
              },
              {
                key: "side",
                label: "Side",
                render: (_, row) => (row.side === "long" ? "Long" : "Short"),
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
            label="Trade side"
            options={SIDES}
            value={side}
            onValueChange={(value) => setSide(value as "all" | Side)}
          />
          <SegmentedControl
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
                render: (_, row) => <span>{signedMoney(row.result)}</span>,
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
                render: (_, row) => (row.side === "long" ? "Long" : "Short"),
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
        <p className={styles.detailResult}>{signedMoney(netPnl(trade))}</p>
      </div>
      <dl className={styles.detailList}>
        <div>
          <dt>Side</dt>
          <dd>{trade.side === "long" ? "Long" : "Short"}</dd>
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
          <dd>{signedMoney(grossPnl(trade, trade.exit.priceCents))}</dd>
        </div>
        <div>
          <dt>Entry fee</dt>
          <dd>{money(trade.entryFeeCents)}</dd>
        </div>
        <div>
          <dt>Exit fee</dt>
          <dd>{money(trade.exit.feeCents)}</dd>
        </div>
        <div>
          <dt>Total fees</dt>
          <dd>{money(tradeFees(trade))}</dd>
        </div>
        <div>
          <dt>Net result</dt>
          <dd>{signedMoney(netPnl(trade))}</dd>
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
