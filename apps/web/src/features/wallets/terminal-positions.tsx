"use client";

import type {
  InstrumentId,
  WalletHoldingsSnapshot,
  WalletId,
  WalletOpenOrder,
  WalletPosition,
} from "@dexera/api-client";
import { EyeIcon, RefreshIcon, ViewOffSlashIcon, Wallet01Icon } from "@hugeicons/core-free-icons";
import { useMemo, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { ScrollArea } from "@/components/arc/scroll-area/scroll-area";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { Loading, SampleCircle, SampleRows } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { findMarket, type MarketCatalog, marketTitle, priceDecimals } from "@/lib/market-format";
import { relativeTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { failureMessage } from "@/lib/web-client";
import { PortfolioNotice } from "./portfolio-wallets";
import {
  aggregateMargin,
  filterHoldings,
  formatAccountLeverage,
  formatLeverage,
  formatQuantity,
  formatRoe,
  formatUsd,
  formatWirePrice,
  marginTone,
  orderBadgeLabel,
  parseDecimal,
} from "./positions-model";
import { shortAddress } from "./provider";
import styles from "./terminal-positions.module.css";
import { isReading, type Wallets } from "./use-wallets";
import { MiniCard, MiniDeck } from "./wallet-card";

const ALL_WALLETS = "all";
type HoldingsTab = "positions" | "orders";

export type TerminalPositionsProps = {
  wallets: Wallets;
  wallet: WalletId | null;
  onWallet: (wallet: WalletId | null) => void;
  snapshot: WalletHoldingsSnapshot | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onConnect: () => void;
  catalog: MarketCatalog;
  currentMarket: InstrumentId;
  onSelectMarket: (id: InstrumentId) => void;
  showOnChart: boolean;
  onToggleChart: () => void;
};

/**
 * Right-panel Positions tab for read-only linked wallets: margin health, open perpetual positions
 * (Entry, Liq., leverage, PnL, ROE), open orders (Limit / TP / SL), and chart overlay toggle.
 */
export function TerminalPositionsPanel({
  wallets,
  wallet,
  onWallet,
  snapshot,
  loading,
  error,
  onRetry,
  onConnect,
  catalog,
  currentMarket,
  onSelectMarket,
  showOnChart,
  onToggleChart,
}: TerminalPositionsProps) {
  const [tab, setTab] = useState<HoldingsTab>("positions");
  const now = useNow();

  const list = wallets.list;
  const filtered = useMemo(() => filterHoldings(snapshot, wallet), [snapshot, wallet]);
  const margin = useMemo(() => aggregateMargin(filtered.wallets), [filtered.wallets]);

  // Initial wallet list load.
  if (list === null && wallets.error === null) {
    return (
      <div className={styles.panel}>
        <Loading loading label="Loading wallets" sample={<PositionsSample />}>
          {() => null}
        </Loading>
      </div>
    );
  }

  // Failed to load wallets.
  if (list === null) {
    return (
      <div className={styles.panel}>
        <Alert tone="warning" title={failureMessage(wallets.error)}>
          <Button type="button" variant="secondary" size="sm" onClick={wallets.reload}>
            Try again
          </Button>
        </Alert>
      </div>
    );
  }

  // No wallets linked yet: invite read-only connection right from the terminal.
  if (list.length === 0) {
    return (
      <div className={styles.emptyWrap}>
        <EmptyState
          icon={<Icon icon={Wallet01Icon} size={22} />}
          title="No wallet connected"
          description="Connect a read-only wallet to see open positions, resting orders, margin health and chart lines."
          action={
            <Button type="button" size="sm" onClick={onConnect}>
              Connect wallet
            </Button>
          }
        />
      </div>
    );
  }

  const reading = list.some(isReading);
  const selectedName = (wallet && wallets.of(wallet)?.wallet.name) ?? "All wallets";
  const seeds = list
    .filter((state) => wallet === null || state.wallet.id === wallet)
    .map((state) => shortAddress(state.wallet.address));
  const showWalletNames = wallet === null && list.length > 1;
  const ratioPct = margin?.marginRatioPct ?? null;
  const ratioTone = marginTone(ratioPct);
  const ratioClamped = ratioPct === null ? 0 : Math.min(100, Math.max(0, ratioPct));
  const updatedMs = margin?.asOfMs ?? snapshot?.as_of_ms ?? null;

  return (
    <div className={styles.panel}>
      <div className={styles.toolbar}>
        {list.length > 1 ? (
          <DropdownMenu
            label={selectedName}
            icon={<MiniDeck seeds={seeds} />}
            value={wallet ?? ALL_WALLETS}
            items={[
              {
                label: "All wallets",
                value: ALL_WALLETS,
                icon: <Icon icon={Wallet01Icon} />,
                onSelect: () => onWallet(null),
              },
              ...list.map(({ wallet: item }, index) => ({
                label: list.some((other, at) => at < index && other.wallet.name === item.name)
                  ? `${item.name} (${index + 1})`
                  : item.name,
                value: item.id,
                icon: <MiniCard seed={shortAddress(item.address)} small />,
                onSelect: () => onWallet(item.id),
              })),
            ]}
          />
        ) : (
          <span className={styles.walletName}>{list[0]?.wallet.name}</span>
        )}
        <div className={styles.toolbarActions}>
          <Tooltip
            content={
              showOnChart
                ? "Hide position and order lines on the chart"
                : "Show position and order lines on the chart"
            }
          >
            <Button
              type="button"
              size="sm"
              variant={showOnChart ? "secondary" : "ghost"}
              aria-pressed={showOnChart}
              onClick={onToggleChart}
            >
              <Icon icon={showOnChart ? EyeIcon : ViewOffSlashIcon} />
              Chart lines
            </Button>
          </Tooltip>
          <Tooltip content="Refresh wallet data">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              loading={reading}
              aria-label="Refresh wallet data"
              onClick={() => {
                for (const state of list) void wallets.read(state.wallet.id);
              }}
            >
              <Icon icon={RefreshIcon} />
            </Button>
          </Tooltip>
        </div>
      </div>

      <PortfolioNotice wallets={wallets} />

      {error && !snapshot && (
        <Alert tone="warning" title={error}>
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </Alert>
      )}

      {margin && (
        <section className={styles.marginCard} aria-label="Margin health">
          <div className={styles.marginHeader}>
            <span className={styles.marginTitle}>Margin health</span>
            <Badge tone={ratioTone} size="sm">
              {ratioPct !== null ? `${ratioPct.toFixed(1)}% used` : "Idle"}
            </Badge>
          </div>
          <div className={styles.meter} aria-hidden="true">
            <div
              className={styles.meterFill}
              data-tone={ratioTone}
              style={{ width: `${ratioClamped}%` }}
            />
          </div>
          <dl className={styles.marginGrid}>
            <div>
              <dt>Account value</dt>
              <dd data-sensitive="">{formatUsd(margin.accountValue)}</dd>
            </div>
            <div>
              <dt>Withdrawable</dt>
              <dd data-sensitive="">{formatUsd(margin.withdrawable)}</dd>
            </div>
            <div>
              <dt>Margin used</dt>
              <dd data-sensitive="">{formatUsd(margin.marginUsed)}</dd>
            </div>
            <div>
              <dt>Leverage</dt>
              <dd>{formatAccountLeverage(margin.accountLeverage)}</dd>
            </div>
          </dl>
        </section>
      )}

      <SegmentedControl
        className={styles.viewControl}
        label="Wallet holdings view"
        value={tab}
        onValueChange={(next) => setTab(next === "orders" ? "orders" : "positions")}
        options={[
          {
            value: "positions",
            label: "Positions",
            accessory: <span className={styles.count}>{filtered.positions.length}</span>,
          },
          {
            value: "orders",
            label: "Orders",
            accessory: <span className={styles.count}>{filtered.orders.length}</span>,
          },
        ]}
      />

      {loading && !snapshot ? (
        <Loading loading label="Loading positions" sample={<PositionsSample />}>
          {() => null}
        </Loading>
      ) : (
        <ScrollArea className={styles.listScroll}>
          {tab === "positions" ? (
            filtered.positions.length === 0 ? (
              <EmptyState
                title="No open positions"
                description="Open perpetual positions from your linked wallets appear here."
              />
            ) : (
              <div className={styles.list}>
                {filtered.positions.map((position) => (
                  <PositionRow
                    key={`${position.wallet_id}:${position.market}`}
                    position={position}
                    catalog={catalog}
                    current={position.market === currentMarket}
                    showWallet={showWalletNames}
                    onSelect={onSelectMarket}
                  />
                ))}
              </div>
            )
          ) : filtered.orders.length === 0 ? (
            <EmptyState
              title="No open orders"
              description="Resting limit, stop and take-profit orders from your linked wallets appear here."
            />
          ) : (
            <div className={styles.list}>
              {filtered.orders.map((order) => (
                <OrderRow
                  key={`${order.wallet_id}:${order.id}`}
                  order={order}
                  catalog={catalog}
                  current={order.market === currentMarket}
                  showWallet={showWalletNames}
                  now={now}
                  onSelect={onSelectMarket}
                />
              ))}
            </div>
          )}
        </ScrollArea>
      )}

      <footer className={styles.footer}>
        <span>Read-only · Hyperliquid</span>
        {updatedMs !== null && <span>Updated {relativeTime(updatedMs, now)}</span>}
      </footer>
    </div>
  );
}

function PositionRow({
  position,
  catalog,
  current,
  showWallet,
  onSelect,
}: {
  position: WalletPosition;
  catalog: MarketCatalog;
  current: boolean;
  showWallet: boolean;
  onSelect: (id: InstrumentId) => void;
}) {
  const instrument = findMarket(catalog, position.market);
  const decimals = instrument ? priceDecimals(instrument) : undefined;
  const pnl = parseDecimal(position.unrealized_pnl) ?? 0;
  const pnlClass = pnl > 0 ? styles.up : pnl < 0 ? styles.down : styles.muted;
  const leverage = formatLeverage(position.leverage);
  const sideLabel = `${position.side === "long" ? "Long" : "Short"}${leverage ? ` ${leverage}` : ""}`;
  const funding = parseDecimal(position.funding_since_open);

  const body = (
    <>
      <div className={styles.cardHead}>
        <div className={styles.marketCell}>
          <MarketLogo market={position.market} size={20} />
          <div className={styles.marketMeta}>
            <span className={styles.marketTitle}>{marketTitle(position.market, instrument)}</span>
            <div className={styles.tags}>
              <Badge tone={position.side === "long" ? "success" : "danger"} size="sm">
                {sideLabel}
              </Badge>
              <span className={styles.subtleTag}>{position.isolated ? "Isolated" : "Cross"}</span>
            </div>
          </div>
        </div>
        <div className={styles.pnlCell}>
          <span className={`${styles.pnlValue} ${pnlClass}`} data-sensitive="">
            {formatUsd(position.unrealized_pnl, { signed: true })}
          </span>
          {typeof position.roe_pct === "number" && (
            <span className={`${styles.roe} ${pnlClass}`}>{formatRoe(position.roe_pct)}</span>
          )}
        </div>
      </div>

      <dl className={styles.metrics}>
        <div>
          <dt>Entry</dt>
          <dd>{formatWirePrice(position.entry_price, decimals)}</dd>
        </div>
        <div>
          <dt>Liq.</dt>
          <dd className={position.liquidation_price ? styles.warning : styles.muted}>
            {formatWirePrice(position.liquidation_price, decimals)}
          </dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd data-sensitive="">{formatUsd(position.notional)}</dd>
        </div>
      </dl>

      {(showWallet || position.margin_used || funding !== null) && (
        <div className={styles.cardFoot}>
          <span data-sensitive="">
            Qty {formatQuantity(position.quantity)}
            {position.margin_used ? ` · Margin ${formatUsd(position.margin_used)}` : ""}
          </span>
          <span>
            {showWallet
              ? position.wallet_name
              : funding !== null
                ? `Funding ${formatUsd(funding, { signed: true })}`
                : ""}
          </span>
        </div>
      )}
    </>
  );

  if (instrument) {
    return (
      <button
        type="button"
        className={styles.card}
        data-current={current ? "true" : undefined}
        aria-current={current ? "true" : undefined}
        onClick={() => onSelect(instrument.id)}
      >
        {body}
      </button>
    );
  }
  return (
    <div className={styles.card} data-current={current ? "true" : undefined}>
      {body}
    </div>
  );
}

function OrderRow({
  order,
  catalog,
  current,
  showWallet,
  now,
  onSelect,
}: {
  order: WalletOpenOrder;
  catalog: MarketCatalog;
  current: boolean;
  showWallet: boolean;
  now: number;
  onSelect: (id: InstrumentId) => void;
}) {
  const instrument = findMarket(catalog, order.market);
  const decimals = instrument ? priceDecimals(instrument) : undefined;
  const badgeTone =
    order.kind === "take_profit"
      ? "success"
      : order.kind === "stop"
        ? "danger"
        : order.side === "buy"
          ? "success"
          : "danger";
  const primaryPrice = order.trigger_price ?? order.price;

  const body = (
    <>
      <div className={styles.cardHead}>
        <div className={styles.marketCell}>
          <MarketLogo market={order.market} size={20} />
          <div className={styles.marketMeta}>
            <span className={styles.marketTitle}>{marketTitle(order.market, instrument)}</span>
            <div className={styles.tags}>
              <Badge tone={badgeTone} size="sm">
                {orderBadgeLabel(order)}
              </Badge>
              {order.reduce_only && <span className={styles.subtleTag}>Reduce</span>}
            </div>
          </div>
        </div>
        <div className={styles.pnlCell}>
          <span className={styles.orderPrice}>{formatWirePrice(primaryPrice, decimals)}</span>
          <span className={styles.subtleTag}>{order.trigger_price ? "Trigger" : "Limit"}</span>
        </div>
      </div>

      <div className={styles.orderMeta}>
        <span data-sensitive="">
          Qty {formatQuantity(order.quantity)}
          {order.trigger_price && order.trigger_price !== order.price
            ? ` · Limit ${formatWirePrice(order.price, decimals)}`
            : ""}
        </span>
        <span>
          {showWallet ? `${order.wallet_name} · ` : ""}
          {relativeTime(order.placed_at_ms, now)}
        </span>
      </div>
    </>
  );

  if (instrument) {
    return (
      <button
        type="button"
        className={styles.card}
        data-current={current ? "true" : undefined}
        aria-current={current ? "true" : undefined}
        onClick={() => onSelect(instrument.id)}
      >
        {body}
      </button>
    );
  }
  return (
    <div className={styles.card} data-current={current ? "true" : undefined}>
      {body}
    </div>
  );
}

function PositionsSample() {
  return (
    <div className={styles.list}>
      <SampleRows row={styles.sampleRow} icon={<SampleCircle size={20} />}>
        <div className={styles.sampleCopy}>
          <span>Market name</span>
          <span>Position summary</span>
        </div>
      </SampleRows>
    </div>
  );
}
