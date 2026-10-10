"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent, useDrawerItem } from "@/components/arc/drawer/drawer";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Input } from "@/components/arc/input/input";
import { LineChart } from "@/components/arc/line-chart/line-chart";
import { MetricCard } from "@/components/arc/metric-card/metric-card";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { SortableDataTable } from "@/components/arc/sortable-data-table/sortable-data-table";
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
  percent,
  portfolioView,
  quantity,
  type Side,
  signedMoney,
  tradeFees,
} from "./model";
import styles from "./portfolio.module.css";
import { loadPortfolioDemo } from "./source";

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
  { value: "drawdown", label: "Drawdown" },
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
      <header className={styles.pageHeader}>
        <div className={styles.titleRow}>
          <h1>Portfolio</h1>
          <Badge>Demo data</Badge>
        </div>
        <p>A fictional portfolio. Explore your performance and the trades behind it.</p>
      </header>
      {source.status === "loading" ? (
        <PortfolioLoading />
      ) : source.status === "error" ? (
        <Alert tone="warning" title="Demo data is unavailable">
          <p>We couldn’t load the portfolio. Check your connection and retry.</p>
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
            description="This demo source contains no history or positions. Reload it to check for records."
            action={
              <Button variant="secondary" onClick={retry}>
                Reload demo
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
      <p role="status">Loading demo portfolio…</p>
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

function MoneyMetric({
  label,
  cents,
  context,
  signed = false,
}: {
  label: string;
  cents: number;
  context: string;
  signed?: boolean;
}) {
  return (
    <MetricCard
      label={label}
      value={Math.abs(cents) / 100}
      prefix={cents < 0 ? "−$" : signed && cents > 0 ? "+$" : "$"}
      decimals={2}
      context={context}
    />
  );
}

function PortfolioData({ data }: { data: DemoPortfolio }) {
  const [period, setPeriod] = useState<Period>("30d");
  const [chart, setChart] = useState("equity");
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
  const chartData = useMemo(
    () =>
      view.curve.map((point) => ({
        key: point.date,
        label: `${dayLabel(point.date)}, 2026 · UTC`,
        axisLabel: dayLabel(point.date),
        values: { equity: point.equityCents, drawdown: point.drawdownPct },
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
        {range}. {view.closed.length} closed trades. Demo portfolio loaded.
      </p>
      <section className={styles.metrics} aria-label="Portfolio metrics">
        <MoneyMetric
          label="Portfolio value"
          cents={view.current.equityCents}
          context={`As of ${dayLabel(view.current.date)}, 2026 · UTC`}
        />
        <MoneyMetric
          label="Realized P&L"
          cents={view.realizedCents}
          context={`${view.closed.length} closed trades in period · net of fees`}
          signed
        />
        <MoneyMetric
          label="Unrealized P&L"
          cents={view.current.unrealizedCents}
          context={`${view.positions.length} open positions · current snapshot`}
          signed
        />
      </section>
      <div className={styles.performance}>
        <section className={styles.chartPanel} aria-labelledby="performance-heading">
          <div className={styles.sectionHeader}>
            <div>
              <h2 id="performance-heading">Performance</h2>
              <p>Change in portfolio value</p>
            </div>
            <SegmentedControl
              options={CHARTS}
              value={chart}
              onValueChange={setChart}
              label="Chart metric"
            />
          </div>
          <p className={styles.change} data-testid="period-change">
            {signedMoney(view.changeCents)}{" "}
            <span>
              {view.changePct > 0 ? "+" : ""}
              {percent(view.changePct)}
            </span>
          </p>
          <LineChart
            data={chartData}
            series={[
              {
                key: chart,
                label: drawdown ? "Drawdown" : "Equity",
                color: "var(--foreground)",
                area: true,
              },
            ]}
            label={drawdown ? "Portfolio drawdown" : "Portfolio equity"}
            height={240}
            includeZero={drawdown}
            curve="linear"
            legend={false}
            formatValue={drawdown ? percent : money}
            formatTick={
              drawdown
                ? (value) => `${value.toFixed(1)}%`
                : (value) => `$${(value / 100_000).toFixed(1)}k`
            }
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
          <p className={styles.caption}>
            Drawdown measures the drop from the highest daily equity in this period.
          </p>
        </section>
        <section className={styles.statistics} aria-labelledby="statistics-heading">
          <h2 id="statistics-heading">Closed trade stats</h2>
          <p>{view.closed.length} trades in this period</p>
          <dl className={styles.statList}>
            <div>
              <dt>Win rate</dt>
              <dd className={styles.winRate}>
                {view.winRate === null ? "Not available" : `${view.winRate.toFixed(1)}%`}
              </dd>
              <span>
                {view.wins} wins · {view.losses} losses ·{" "}
                {view.closed.length - view.wins - view.losses} flat
              </span>
            </div>
            <div>
              <dt>Average win</dt>
              <dd>
                {view.averageWinCents === null ? "No wins" : signedMoney(view.averageWinCents)}
              </dd>
            </div>
            <div>
              <dt>Average loss</dt>
              <dd>
                {view.averageLossCents === null ? "No losses" : signedMoney(view.averageLossCents)}
              </dd>
            </div>
            <div>
              <dt>Total trading fees</dt>
              <dd>{money(view.feesCents)}</dd>
            </div>
          </dl>
          <p className={styles.caption}>
            Wins, losses and averages use each closed trade’s result after entry and exit fees.
          </p>
        </section>
      </div>
      <section aria-labelledby="positions-heading" className={styles.section}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 id="positions-heading">
              Open positions <span className={styles.count}>{view.positions.length}</span>
            </h2>
            <p>Current snapshot · USD perpetuals · P&L before entry fees</p>
          </div>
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
          <EmptyState
            title="No open positions"
            description="Every position in this demo has been closed. Their results are in trade history."
          />
        )}
        <p className={styles.caption}>
          Cash balance {money(view.current.cashCents)} + unrealized P&L{" "}
          {signedMoney(view.current.unrealizedCents)} = portfolio value{" "}
          {money(view.current.equityCents)}.
        </p>
      </section>
      <section aria-labelledby="history-heading" className={styles.section}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 id="history-heading">Trade history</h2>
            <p>Closed in the selected period. Open a trade to see its result.</p>
          </div>
        </div>
        <div className={styles.filters}>
          <div className={styles.search}>
            <Input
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
          {filtered.length} of {view.closed.length} trades · Filtered net result{" "}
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
                : "Choose a longer period to explore the demo history."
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
      <details className={styles.conventions}>
        <summary>How this demo is calculated</summary>
        <div>
          <p>
            The account starts with {money(data.initialBalanceCents)}. All positions are linear USD
            perpetuals. There are no deposits, withdrawals, funding payments or liquidation events.
          </p>
          <p>
            Realized P&L is the net result of trades closed after the period’s opening observation
            and through its ending observation. Unrealized P&L is the current mark-to-market result
            before entry fees. Open positions and portfolio value always show the latest snapshot.
          </p>
          <p>
            Entry fees reduce cash when a trade opens. A closed trade’s result includes both fees,
            once. Daily equity equals cash plus unrealized P&L. Period change includes realized P&L,
            the change in unrealized P&L and the change in fees on open positions.
          </p>
          <p>
            Prices and trades are fictional, fixed as of {view.current.date} at 00:00 UTC. Drawdown
            uses daily observations within the selected period; it does not measure intraday losses.
            History filters only change the trade list and filtered total.
          </p>
        </div>
      </details>
      <Drawer
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DrawerContent
          className={styles.tradeDrawer}
          title={detail ? `${detail.asset} ${detail.side} trade` : "Trade detail"}
          description={detail ? `${detail.id} · Demo data · USD perpetual` : undefined}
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
        <p>After entry and exit fees</p>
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
      <section>
        <h3>Trade note</h3>
        <p>{trade.note}</p>
      </section>
      <p className={styles.caption}>
        Result = {trade.side === "long" ? "(exit − entry)" : "(entry − exit)"} × size − entry fee −
        exit fee. Funding and slippage are zero in this demo.
      </p>
    </div>
  );
}
