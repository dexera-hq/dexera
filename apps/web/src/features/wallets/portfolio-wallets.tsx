"use client";

import type { WalletId } from "@dexera/api-client";
import { RefreshIcon, Wallet01Icon } from "@hugeicons/core-free-icons";
import Link from "next/link";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Progress } from "@/components/arc/progress/progress";
import { Icon } from "@/components/icon/icon";
import { ROUTES } from "@/lib/routes";
import { failureMessage } from "@/lib/web-client";
import { shortAddress } from "./provider";
import { BUSY, isReading, isUnread, type Wallets } from "./use-wallets";
import { CardFan, LinkedCard, MiniCard, MiniDeck } from "./wallet-card";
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
  const list = wallets.list ?? [];
  if (list.length === 0) return null;
  const reading = list.some(isReading);
  const name = (wallet && wallets.of(wallet)?.wallet.name) ?? "All wallets";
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

/** Above the portfolio: what reading the wallets met. */
export function PortfolioNotice({ wallets }: { wallets: Wallets }) {
  const list = wallets.list ?? [];
  const failed = list.find((state) => state.reading === "failed");
  const waiting = list.some((state) => state.reading === "waiting");
  const first = list.filter((state) => state.reading !== "idle" && isUnread(state));
  return (
    <>
      {failed && (
        <Alert tone="warning" title={`${failed.wallet.name} couldn't be read. Showing what was.`}>
          {failed.error === undefined ? "Try again in a moment." : failureMessage(failed.error)}
        </Alert>
      )}
      {!failed && waiting && (
        <p role="status" className={styles.note}>
          {BUSY}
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
  const { list } = wallets;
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
        <Button type="button" onClick={onConnect}>
          Connect wallet
        </Button>
      </section>
    );
  }
  const unread = list.filter(isUnread);
  const failed = list.find((state) => state.reading === "failed");
  if (unread.length > 0 || failed) {
    return (
      <div className={styles.unread}>
        {unread.map((state) => (
          <LinkedCard key={state.wallet.id} wallet={state.wallet} waiting={isReading(state)} />
        ))}
        <PortfolioNotice wallets={wallets} />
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
      icon={<Icon icon={Wallet01Icon} size={24} />}
      title="No Hyperliquid history yet"
      description=""
      action={<Link href={ROUTES.settings}>Manage wallets</Link>}
    />
  );
}
