"use client";

import type { WalletId } from "@dexera/api-client";
import { RefreshIcon, Wallet01Icon } from "@hugeicons/core-free-icons";
import Link from "next/link";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Progress } from "@/components/arc/progress/progress";
import { Icon } from "@/components/icon/icon";
import { ROUTES } from "@/lib/routes";
import { failureMessage } from "@/lib/web-client";
import { shortAddress } from "./provider";
import type { Wallets } from "./use-wallets";
import { CardFan, MiniCard, MiniDeck, WalletCard } from "./wallet-card";
import styles from "./wallets.module.css";

const ALL = "all";

/** Which wallet the portfolio shows, and reading them again. */
export function WalletActions({
  wallets,
  wallet,
  onWallet,
}: {
  wallets: Wallets;
  wallet: WalletId | null;
  onWallet: (wallet: WalletId | null) => void;
}) {
  const list = wallets.wallets ?? [];
  if (list.length === 0) return null;
  const reading = list.some((state) => state.reading === "reading" || state.reading === "waiting");
  const name = list.find((state) => state.wallet.id === wallet)?.wallet.name ?? "All wallets";
  const seeds = list
    .filter((state) => wallet === null || state.wallet.id === wallet)
    .map((state) => shortAddress(state.wallet.address));
  return (
    <div className={styles.pageActions}>
      {list.length > 1 && (
        <DropdownMenu
          label={name}
          icon={<MiniDeck seeds={seeds} />}
          value={wallet ?? ALL}
          items={[
            {
              label: "All wallets",
              value: ALL,
              icon: <Icon icon={Wallet01Icon} />,
              onSelect: () => onWallet(null),
            },
            ...list.map(({ wallet: item }, index) => ({
              // Names may repeat, and a menu tells its items apart by their label.
              label: list.some((other, at) => at < index && other.wallet.name === item.name)
                ? `${item.name} (${index + 1})`
                : item.name,
              value: item.id,
              icon: <MiniCard seed={shortAddress(item.address)} small />,
              onSelect: () => onWallet(item.id),
            })),
          ]}
        />
      )}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        loading={reading}
        onClick={() => {
          for (const state of list) void wallets.read(state.wallet.id);
        }}
      >
        <Icon icon={RefreshIcon} /> Refresh
      </Button>
    </div>
  );
}

/** Above the portfolio: that it is a demo, or what reading the wallets met. */
export function PortfolioNotice({
  wallets,
  demo,
  simulated = false,
  onConnect,
}: {
  wallets: Wallets;
  demo: boolean;
  /** A pretend Hyperliquid was read, in offline development. */
  simulated?: boolean;
  onConnect: () => void;
}) {
  if (demo) {
    return (
      <div className={styles.demo}>
        <p className={styles.note}>
          Demo data, simulated for local development. These are not your trades or funds.
        </p>
        <Button type="button" size="sm" onClick={onConnect}>
          Connect wallet
        </Button>
      </div>
    );
  }
  const list = wallets.wallets ?? [];
  const failed = list.find((state) => state.reading === "failed");
  const waiting = list.some((state) => state.reading === "waiting");
  const first = list.filter((state) => state.reading !== "idle" && !state.wallet.sync?.complete);
  return (
    <>
      {simulated && (
        <div className={styles.demo}>
          <Badge tone="warning">Simulated Hyperliquid</Badge>
          <p className={styles.note}>Offline development. These are not your trades or funds.</p>
        </div>
      )}
      {failed && (
        <Alert tone="warning" title={`${failed.wallet.name} couldn't be read. Showing what was.`}>
          {failed.error === undefined ? "Try again in a moment." : failureMessage(failed.error)}
        </Alert>
      )}
      {!failed && waiting && (
        <p role="status" className={styles.note}>
          Hyperliquid is busy. Reading goes on by itself within a minute or two.
        </p>
      )}
      {!failed &&
        first.map(({ wallet }) => (
          <Progress
            key={wallet.id}
            value={wallet.sync?.progress_pct ?? 0}
            label={`Reading ${wallet.name}`}
            showValue
          />
        ))}
    </>
  );
}

/** In place of a portfolio there are no figures for. */
export function PortfolioEmpty({
  wallets,
  onConnect,
}: {
  wallets: Wallets;
  onConnect: () => void;
}) {
  const icon = <Icon icon={Wallet01Icon} size={24} />;
  const list = wallets.wallets;
  if (list === null) {
    return (
      <Alert tone="warning" title={failureMessage(wallets.error)}>
        <Button type="button" variant="secondary" size="sm" onClick={wallets.reload}>
          Try again
        </Button>
      </Alert>
    );
  }
  if (list.length === 0) {
    return (
      <section className={styles.hero}>
        <CardFan />
        <h2 className={styles.heroTitle}>Connect a wallet to see your portfolio</h2>
        <p className={styles.heroText}>
          Dexera reads its Hyperliquid equity, trades, fees and funding. Read-only: it can't trade,
          move funds or see your keys.
        </p>
        <Button type="button" onClick={onConnect}>
          Connect wallet
        </Button>
      </section>
    );
  }
  const unread = list.filter((state) => !state.wallet.sync?.complete);
  const failed = list.find((state) => state.reading === "failed");
  if (unread.length > 0 || failed) {
    return (
      <div className={styles.unread}>
        {unread.map(({ wallet, reading }) => (
          <WalletCard
            key={wallet.id}
            seed={shortAddress(wallet.address)}
            inked={wallet.sync?.progress_pct ?? 0}
            waiting={reading === "reading" || reading === "waiting"}
            top={<span className={styles.connectorName}>{wallet.name}</span>}
            foot={<span data-sensitive="">{shortAddress(wallet.address)}</span>}
          />
        ))}
        <PortfolioNotice wallets={wallets} demo={false} onConnect={onConnect} />
        {failed && (
          <div className={styles.actions}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void wallets.read(failed.wallet.id)}
            >
              Try again
            </Button>
          </div>
        )}
      </div>
    );
  }
  return (
    <EmptyState
      icon={icon}
      title="No Hyperliquid history yet"
      description="Once a connected wallet holds or trades something on Hyperliquid, it shows here."
      action={<Link href={ROUTES.settings}>Manage wallets</Link>}
    />
  );
}
