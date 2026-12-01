"use client";

import { API_LIMITS, type Wallet, type WalletId } from "@dexera/api-client";
import {
  MoreHorizontalIcon,
  RefreshIcon,
  SecurityCheckIcon,
  Unlink01Icon,
} from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { InlineEdit } from "@/components/arc/inline-edit/inline-edit";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Progress } from "@/components/arc/progress/progress";
import { failureReason } from "@/components/cooldown/failure-reason";
import { Icon } from "@/components/icon/icon";
import { Loading } from "@/components/loading/loading";
import {
  SettingsBlock,
  SettingsGroup,
  SettingsRow,
} from "@/components/settings-list/settings-list";
import { leaveIfSignedOut } from "@/lib/login";
import { overLimit } from "@/lib/text";
import { MINUTE_MS, relativeTime } from "@/lib/time";
import { errorCode, failureMessage } from "@/lib/web-client";
import { disconnect, saveName } from "./api";
import { ConnectDialog, type Connecting } from "./connect-dialog";
import { shortAddress } from "./provider";
import { useWallets, type WalletState, type Wallets } from "./use-wallets";
import { BLANK, WalletCard } from "./wallet-card";
import styles from "./wallets.module.css";

/** The wallets linked to the account: connect, rename, refresh, prove again, disconnect. */
export function WalletSettings() {
  const wallets = useWallets();
  const [connecting, setConnecting] = useState<Connecting | null>(null);
  const [leaving, setLeaving] = useState<Wallet | null>(null);
  return (
    <SettingsGroup title="Wallets">
      <Loading
        loading={wallets.wallets === null && wallets.error === null}
        label="Loading wallets"
        sample={
          <SettingsRow label="Your wallets" hint="Connected for reading only.">
            <Button type="button" size="sm">
              Connect wallet
            </Button>
          </SettingsRow>
        }
      >
        {() => (
          <div className={wallets.wallets === null ? "" : styles.cards}>
            {wallets.wallets === null ? (
              <SettingsBlock>
                <Alert tone="warning" title={failureMessage(wallets.error)}>
                  <Button type="button" variant="secondary" size="sm" onClick={wallets.reload}>
                    Try again
                  </Button>
                </Alert>
              </SettingsBlock>
            ) : (
              <>
                <AnimatePresence initial={false}>
                  {wallets.wallets.map((state) => (
                    <WalletItem
                      key={state.wallet.id}
                      state={state}
                      wallets={wallets}
                      onProve={() => setConnecting({ again: state.wallet })}
                      onDisconnect={() => setLeaving(state.wallet)}
                    />
                  ))}
                </AnimatePresence>
                <div className={styles.next}>
                  <WalletCard seed={BLANK} formed={false} />
                  <div className={styles.nextText}>
                    <p className={styles.lead}>
                      {wallets.wallets.length === 0 ? "No wallet connected" : "Add a wallet"}
                    </p>
                    <p className={styles.note}>
                      {wallets.full
                        ? `You can connect up to ${API_LIMITS.wallets}.`
                        : "Read-only. Dexera can't trade, move funds or see your keys."}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      disabled={wallets.full}
                      onClick={() => setConnecting({})}
                    >
                      Connect wallet
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </Loading>
      <ConnectDialog
        connecting={connecting}
        wallets={wallets}
        onClose={() => setConnecting(null)}
      />
      <DisconnectDialog
        wallet={leaving}
        onClose={() => setLeaving(null)}
        onGone={(id) => {
          wallets.remove(id);
          setLeaving(null);
        }}
      />
    </SettingsGroup>
  );
}

/** Now, kept to the minute while the page is open. */
function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function WalletItem({
  state: { wallet, reading, error },
  wallets,
  onProve,
  onDisconnect,
}: {
  state: WalletState;
  wallets: Wallets;
  onProve: () => void;
  onDisconnect: () => void;
}) {
  const now = useMinute();
  const reduced = useReducedMotion();
  const { sync } = wallet;
  const status =
    reading === "reading"
      ? "Reading Hyperliquid"
      : reading === "waiting"
        ? "Hyperliquid is busy. Reading goes on within a minute or two."
        : reading === "failed"
          ? error === undefined
            ? "Not fully read"
            : failureMessage(error)
          : !sync?.complete
            ? "Not fully read"
            : sync.empty
              ? "No Hyperliquid history yet"
              : `Read ${relativeTime(Math.min(sync.as_of_ms, now), now)}`;
  return (
    <motion.div
      className={styles.item}
      role="group"
      aria-label={wallet.name}
      exit={{ opacity: 0, scale: reduced ? 1 : 0.94 }}
      transition={{ duration: motionTokens.duration.exit }}
    >
      <WalletCard
        seed={shortAddress(wallet.address)}
        inked={sync?.progress_pct ?? 0}
        waiting={reading === "reading" || reading === "waiting"}
        top={
          <>
            <div className={styles.about}>
              <InlineEdit
                label="Wallet name"
                value={wallet.name}
                variant="body"
                brief
                validate={(name) =>
                  name === "" ? "Enter a name." : overLimit(name, API_LIMITS.wallet_name_chars)
                }
                onSave={async (name) => {
                  await saveName(wallet.id, name);
                  wallets.rename(wallet.id, name);
                }}
                failureReason={(failure) => {
                  leaveIfSignedOut(failure);
                  return failureReason(failure);
                }}
              />
            </div>
            <DropdownMenu
              label={`${wallet.name} actions`}
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={styles.more ?? ""}
                  aria-label={`${wallet.name} actions`}
                >
                  <Icon icon={MoreHorizontalIcon} size={18} />
                </Button>
              }
              items={[
                {
                  label: "Refresh",
                  icon: <Icon icon={RefreshIcon} />,
                  disabled: reading === "reading" || reading === "waiting",
                  onSelect: () => void wallets.read(wallet.id),
                },
                {
                  label: "Verify again",
                  icon: <Icon icon={SecurityCheckIcon} />,
                  onSelect: onProve,
                },
                {
                  label: "Disconnect",
                  icon: <Icon icon={Unlink01Icon} />,
                  destructive: true,
                  separatorBefore: true,
                  onSelect: onDisconnect,
                },
              ]}
            />
          </>
        }
        foot={<span data-sensitive="">{shortAddress(wallet.address)}</span>}
      />
      <p role="status" className={styles.note}>
        {status}
      </p>
      {(reading === "reading" || reading === "waiting") && !sync?.complete && (
        <Progress value={sync?.progress_pct ?? 0} aria-label={`Reading ${wallet.name}`} />
      )}
    </motion.div>
  );
}

function DisconnectDialog({
  wallet,
  onClose,
  onGone,
}: {
  wallet: Wallet | null;
  onClose: () => void;
  onGone: (id: WalletId) => void;
}) {
  const [shown, setShown] = useState<Wallet | null>(wallet);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (wallet && wallet !== shown) {
    setShown(wallet);
    setError(null);
  }
  const confirm = async () => {
    if (!wallet) return;
    setBusy(true);
    setError(null);
    try {
      await disconnect(wallet.id);
      onGone(wallet.id);
    } catch (failure) {
      // Gone already, from another tab.
      if (errorCode(failure) === "unknown_wallet") onGone(wallet.id);
      else if (!leaveIfSignedOut(failure)) setError(failure);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={wallet !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        title={`Disconnect ${shown?.name ?? "wallet"}?`}
        description="Everything Dexera stored for it is deleted now: its trades, totals and balances. Nothing changes in your wallet or on Hyperliquid."
      >
        <div className={styles.steps}>
          {shown && (
            // Its lines fall flat and its ink goes with what is deleted.
            <WalletCard
              seed={shortAddress(shown.address)}
              formed={!busy && wallet !== null}
              inked={busy || wallet === null ? 0 : (shown.sync?.progress_pct ?? 0)}
              top={<span className={styles.connectorName}>{shown.name}</span>}
              foot={<span data-sensitive="">{shortAddress(shown.address)}</span>}
            />
          )}
          {error !== null && (
            <Alert tone="warning" title="Still connected">
              {failureReason(error)}
            </Alert>
          )}
          <div className={styles.actions}>
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" variant="danger" loading={busy} onClick={() => void confirm()}>
              Disconnect
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
