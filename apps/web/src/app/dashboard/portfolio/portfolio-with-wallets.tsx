"use client";

import type { WalletId } from "@dexera/api-client";
import { type ReactNode, useEffect, useState } from "react";
import { Portfolio } from "@/features/portfolio/portfolio";
import { ConnectDialog } from "@/features/wallets/connect-dialog";
import {
  PortfolioEmpty,
  PortfolioNotice,
  WalletActions,
} from "@/features/wallets/portfolio-wallets";
import { useRefresh } from "@/features/wallets/use-refresh";
import { useWallets } from "@/features/wallets/use-wallets";

/** The portfolio with the wallets it is read from, which another feature supplies. */
export function PortfolioWithWallets() {
  const wallets = useWallets();
  const [connecting, setConnecting] = useState(false);
  const [chosen, setChosen] = useState<WalletId | null>(null);
  useRefresh(wallets);
  const list = wallets.wallets ?? [];
  // A wallet that is gone, here or in another tab, is no longer shown.
  const wallet = list.some((state) => state.wallet.id === chosen) ? chosen : null;
  const revision = list
    .map(
      (state) =>
        `${state.wallet.id}:${state.wallet.sync?.as_of_ms ?? 0}:${state.wallet.sync?.complete ?? false}`,
    )
    .join();
  const connect = () => setConnecting(true);
  const page = (
    <Portfolio
      revision={revision}
      wallet={wallet}
      waiting={wallets.wallets === null && wallets.error === null}
      reading={list.some((state) => state.reading !== "failed" && !state.wallet.sync?.complete)}
      actions={<WalletActions wallets={wallets} wallet={wallet} onWallet={setChosen} />}
      notice={<PortfolioNotice wallets={wallets} />}
      empty={<PortfolioEmpty wallets={wallets} onConnect={connect} />}
    />
  );
  return (
    <>
      <Still held={connecting}>{page}</Still>
      <Connect open={connecting} wallets={wallets} onClose={() => setConnecting(false)} />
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

const NEW = {};

function Connect({
  open,
  wallets,
  onClose,
}: {
  open: boolean;
  wallets: ReturnType<typeof useWallets>;
  onClose: () => void;
}) {
  return <ConnectDialog connecting={open ? NEW : null} wallets={wallets} onClose={onClose} />;
}
