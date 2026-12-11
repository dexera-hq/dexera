"use client";

import type { WalletId } from "@dexera/api-client";
import { type ReactNode, useEffect, useState } from "react";
import type { Trade } from "@/features/portfolio/model";
import { Portfolio } from "@/features/portfolio/portfolio";
import { ConnectDialog, type Connecting } from "@/features/wallets/connect-dialog";
import {
  PortfolioEmpty,
  PortfolioNotice,
  WalletActions,
} from "@/features/wallets/portfolio-wallets";
import { useRefresh } from "@/features/wallets/use-refresh";
import { isUnread, useWallets } from "@/features/wallets/use-wallets";
import { useOpened } from "@/lib/use-opened";

/** The portfolio with the wallets it is read from, which another feature supplies. */
export function PortfolioWithWallets({ initialTrade }: { initialTrade?: Trade["replay"] }) {
  const wallets = useWallets();
  const connecting = useOpened<Connecting>();
  const [chosen, setChosen] = useState<WalletId | null>(initialTrade?.wallet ?? null);
  useRefresh(wallets);
  const list = wallets.list ?? [];
  // A wallet that is gone, here or in another tab, is no longer shown.
  const wallet = chosen && wallets.of(chosen) ? chosen : null;
  const revision = list
    .map(
      (state) =>
        `${state.wallet.id}:${state.wallet.sync?.as_of_ms ?? 0}:${state.wallet.sync?.complete ?? false}`,
    )
    .join();
  const page = (
    <Portfolio
      initialTrade={initialTrade}
      revision={revision}
      wallet={wallet}
      waiting={wallets.list === null && wallets.error === null}
      reading={list.some((state) => state.reading !== "failed" && isUnread(state))}
      actions={<WalletActions wallets={wallets} wallet={wallet} onWallet={setChosen} />}
      notice={<PortfolioNotice wallets={wallets} />}
      empty={<PortfolioEmpty wallets={wallets} onConnect={() => connecting.show({})} />}
    />
  );
  return (
    <>
      <Still held={connecting.opened?.open ?? false}>{page}</Still>
      <ConnectDialog opened={connecting.opened} wallets={wallets} onClose={connecting.close} />
    </>
  );
}

/** As long as the dialog takes to leave. */
const LEAVING_MS = 300;

/**
 * Keeps what it shows while the dialog is in front and until it has left: a whole portfolio built
 * behind it would stall its movements.
 */
function Still({ held, children }: { held: boolean; children: ReactNode }) {
  const [still, setStill] = useState(held);
  const [kept, setKept] = useState(children);
  if (held && !still) {
    setStill(true);
    setKept(children);
  }
  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(() => setStill(false), LEAVING_MS);
    return () => window.clearTimeout(timer);
  }, [held]);
  return still ? kept : children;
}
