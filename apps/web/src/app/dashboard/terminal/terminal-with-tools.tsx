"use client";

import type { WalletId } from "@dexera/api-client";
import { type ComponentProps, useCallback, useMemo, useState } from "react";
import { AlertsPanel } from "@/features/alerts/alerts-panel";
import { Terminal, type ToolContext } from "@/features/terminal/terminal";
import { ConnectDialog, type Connecting } from "@/features/wallets/connect-dialog";
import { filterHoldings, priceLinesFor } from "@/features/wallets/positions-model";
import { TerminalPositionsPanel } from "@/features/wallets/terminal-positions";
import { useRefresh } from "@/features/wallets/use-refresh";
import { useWalletPositions } from "@/features/wallets/use-wallet-positions";
import { useWallets } from "@/features/wallets/use-wallets";
import { useOpened } from "@/lib/use-opened";

/** The terminal with the tool tabs and chart overlays other features supply. */
export function TerminalWithTools(
  props: Omit<ComponentProps<typeof Terminal>, "tools" | "priceLines">,
) {
  const wallets = useWallets();
  const connecting = useOpened<Connecting>();
  const [chosen, setChosen] = useState<WalletId | null>(null);
  const [showOnChart, setShowOnChart] = useState(true);
  useRefresh(wallets);

  const list = wallets.list ?? [];
  const wallet = chosen && wallets.of(chosen) ? chosen : null;
  const revision = list
    .map(
      (state) =>
        `${state.wallet.id}:${state.wallet.sync?.as_of_ms ?? 0}:${state.wallet.sync?.complete ?? false}`,
    )
    .join();
  const holdings = useWalletPositions(revision, list.length > 0);
  const filtered = useMemo(
    () => filterHoldings(holdings.snapshot, wallet),
    [holdings.snapshot, wallet],
  );

  const openConnect = useCallback(() => connecting.show({}), [connecting]);
  const toggleChart = useCallback(() => setShowOnChart((visible) => !visible), []);

  const tools = useCallback(
    ({ instrument, catalog, currentPrice, onSelectInstrument }: ToolContext) => [
      {
        id: "alerts",
        label: "Alerts",
        content: <AlertsPanel instrument={instrument.id} currentPrice={currentPrice} />,
      },
      {
        id: "positions",
        label: "Positions",
        content: (
          <TerminalPositionsPanel
            wallets={wallets}
            wallet={wallet}
            onWallet={setChosen}
            snapshot={holdings.snapshot}
            loading={holdings.loading}
            error={holdings.error}
            onRetry={holdings.reload}
            onConnect={openConnect}
            catalog={catalog}
            currentMarket={instrument.id}
            onSelectMarket={onSelectInstrument}
            showOnChart={showOnChart}
            onToggleChart={toggleChart}
          />
        ),
      },
    ],
    [
      wallets,
      wallet,
      holdings.snapshot,
      holdings.loading,
      holdings.error,
      holdings.reload,
      openConnect,
      showOnChart,
      toggleChart,
    ],
  );

  const priceLines = useCallback(
    ({ instrument }: ToolContext) =>
      showOnChart ? priceLinesFor(instrument.id, filtered.positions, filtered.orders) : [],
    [showOnChart, filtered.positions, filtered.orders],
  );

  return (
    <>
      <Terminal {...props} tools={tools} priceLines={priceLines} />
      <ConnectDialog opened={connecting.opened} wallets={wallets} onClose={connecting.close} />
    </>
  );
}
