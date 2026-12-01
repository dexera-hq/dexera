"use client";

import { API_LIMITS, type WalletId } from "@dexera/api-client";
import { type ReactNode, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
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
import { Balances, Coverage } from "./holdings";
import { JournalEditor } from "./journal-editor";
import { JournalList } from "./journal-list";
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
  revision,
  wallet,
  waiting,
  reading,
  actions,
  notice,
  empty,
}: PortfolioProps) {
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
            ) : !source.view ? (
              <section
                aria-labelledby="empty-portfolio"
                className={reading ? undefined : styles.empty}
              >
                <h2 id="empty-portfolio" className={styles.srOnly}>
                  Portfolio overview
                </h2>
                {empty}
                {reading && (
                  <Loading loading label="Reading wallets" sample={<PortfolioSample />}>
                    {() => null}
                  </Loading>
                )}
              </section>
            ) : (
              <>
                {notice}
                <PortfolioData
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

function PortfolioData({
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
  const [historyMode, setHistoryMode] = useState("history");
  const [journalRevision, setJournalRevision] = useState(0);
  const [journalDirty, setJournalDirty] = useState(false);
  const [journalBusy, setJournalBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const returnFocus = () => {
    const target = trigger.current?.isConnected
      ? trigger.current
      : history.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    target?.focus();
  };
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
        <PerformanceChart view={view} />
      </div>
      <div id="portfolio-positions" tabIndex={-1} className={`${styles.holdings} ${styles.anchor}`}>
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
              setHistoryMode("history");
              setQuery(asset);
              setSide("all");
              setOutcome("all");
              requestAnimationFrame(() => {
                history.current?.scrollIntoView({ block: "start", behavior: "instant" });
                search.current?.focus({ preventScroll: true });
              });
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
          <h2 id="history-heading">
            {historyMode === "journal" ? "Trading journal" : "Trade history"}
          </h2>
          <SegmentedControl
            className={controls.segmented}
            label="History view"
            value={historyMode}
            onValueChange={setHistoryMode}
            options={[
              { value: "history", label: "History" },
              { value: "journal", label: "Journal" },
            ]}
          />
          {historyMode === "history" && (
            <p className={styles.caption}>{periodLabel(view.period)}</p>
          )}
        </div>
        {historyMode === "journal" ? (
          <JournalList
            revision={journalRevision}
            onOpen={(trade, button) => {
              trigger.current = button;
              setSelected(trade);
            }}
          />
        ) : (
          <>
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
              {filtered.length} of {view.closed.length} trades
              {view.wallets.tradesCut ? " (the newest)" : ""} · Net P&L{" "}
              {signedMoney(view.filteredNetCents)}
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
                title={
                  view.closed.length ? "No matching trades" : "No closed trades in this period"
                }
                description=""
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
          </>
        )}
      </section>
      <Coverage view={view} />
      <Drawer
        open={selected !== null}
        onOpenChange={(open) => {
          if (open || journalBusy) return;
          if (journalDirty) setDiscard(true);
          else setSelected(null);
        }}
      >
        <DrawerContent
          className={styles.tradeDrawer}
          title={detail ? `${detail.asset} ${detail.side} trade` : "Trade detail"}
          description={detail ? `${detail.id} · USD perpetual` : undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus();
          }}
        >
          {detail && (
            <>
              <TradeDetail trade={detail} />
              <JournalEditor
                key={`${detail.walletId}/${detail.tradeNumber}`}
                trade={detail}
                onDirty={setJournalDirty}
                onBusy={setJournalBusy}
                onSaved={() => setJournalRevision((value) => value + 1)}
              />
            </>
          )}
        </DrawerContent>
      </Drawer>
      <Dialog open={discard} onOpenChange={setDiscard}>
        <DialogContent
          title="Discard unsaved journal changes?"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (selected)
              document
                .querySelector<HTMLTextAreaElement>('[aria-label="Trade journal"] textarea')
                ?.focus();
            else returnFocus();
          }}
        >
          <div className={styles.filters}>
            <Button variant="secondary" onClick={() => setDiscard(false)}>
              Keep editing
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setDiscard(false);
                setJournalDirty(false);
                setSelected(null);
              }}
            >
              Discard changes
            </Button>
          </div>
        </DialogContent>
      </Dialog>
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
