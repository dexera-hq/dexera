"use client";

import { API_LIMITS, type Wallet, type WalletId } from "@dexera/api-client";
import {
  MoreHorizontalIcon,
  RefreshIcon,
  SecurityCheckIcon,
  Unlink01Icon,
} from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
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
import { SettingsBlock, SettingsGroup } from "@/components/settings-list/settings-list";
import { leaveIfSignedOut } from "@/lib/login";
import { overLimit } from "@/lib/text";
import { useOpened } from "@/lib/use-opened";
import { errorCode, failureMessage } from "@/lib/web-client";
import { disconnect, saveName } from "./api";
import { ConnectDialog, type Connecting } from "./connect-dialog";
import {
  BUSY,
  isReading,
  isUnread,
  useWallets,
  type WalletState,
  type Wallets,
} from "./use-wallets";
import { BLANK, LinkedCard, SampleCard, WalletCard } from "./wallet-card";
import styles from "./wallets.module.css";

/** The wallets linked to the account: connect, rename, refresh, prove again, disconnect. */
export function WalletSettings() {
  const wallets = useWallets();
  const connecting = useOpened<Connecting>();
  const leaving = useOpened<Wallet>();
  return (
    <SettingsGroup title="Wallets">
      <Loading
        loading={wallets.list === null && wallets.error === null}
        label="Loading wallets"
        sample={
          <div className={styles.cards}>
            <SampleCard />
            <SampleCard />
          </div>
        }
      >
        {() => (
          <div className={wallets.list === null ? "" : styles.cards}>
            {wallets.list === null ? (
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
                  {wallets.list.map((state) => (
                    <WalletItem
                      key={state.wallet.id}
                      state={state}
                      wallets={wallets}
                      onProve={() => connecting.show({ again: state.wallet })}
                      onDisconnect={() => leaving.show(state.wallet)}
                    />
                  ))}
                </AnimatePresence>
                <div className={styles.next}>
                  <WalletCard seed={BLANK} formed={false} />
                  <div className={styles.nextText}>
                    {wallets.full && (
                      <p className={styles.note}>Limit of {API_LIMITS.wallets} reached</p>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      disabled={wallets.full}
                      onClick={() => connecting.show({})}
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
      <ConnectDialog opened={connecting.opened} wallets={wallets} onClose={connecting.close} />
      {leaving.opened && (
        <DisconnectDialog
          key={leaving.opened.key}
          wallet={leaving.opened.shown}
          open={leaving.opened.open}
          onClose={leaving.close}
          onGone={(id) => {
            wallets.remove(id);
            leaving.close();
          }}
        />
      )}
    </SettingsGroup>
  );
}

/** What reading a wallet is at, where its card does not say it. */
function statusOf({ wallet: { sync }, reading, error }: WalletState): string {
  switch (reading) {
    case "reading":
      return "Reading Hyperliquid";
    case "waiting":
      return BUSY;
    case "failed":
      return error === undefined ? "Not fully read" : failureMessage(error);
    case "idle":
      if (!sync?.complete) return "Not fully read";
      return sync.empty ? "No Hyperliquid history yet" : "";
  }
}

function WalletItem({
  state,
  wallets,
  onProve,
  onDisconnect,
}: {
  state: WalletState;
  wallets: Wallets;
  onProve: () => void;
  onDisconnect: () => void;
}) {
  const reduced = useReducedMotion();
  const { wallet } = state;
  const reading = isReading(state);
  return (
    <motion.div
      className={styles.item}
      role="group"
      aria-label={wallet.name}
      exit={{ opacity: 0, scale: reduced ? 1 : 0.94 }}
      transition={{ duration: motionTokens.duration.exit }}
    >
      <LinkedCard
        wallet={wallet}
        waiting={reading}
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
                  disabled: reading,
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
      />
      <p role="status" className={styles.note}>
        {statusOf(state)}
      </p>
      {reading && isUnread(state) && (
        <Progress value={wallet.sync?.progress_pct ?? 0} aria-label={`Reading ${wallet.name}`} />
      )}
    </motion.div>
  );
}

function DisconnectDialog({
  wallet,
  open,
  onClose,
  onGone,
}: {
  wallet: Wallet;
  open: boolean;
  onClose: () => void;
  onGone: (id: WalletId) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Its lines fall flat and its ink goes with what is deleted.
  const going = busy || !open;
  const confirm = async () => {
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
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        title={`Disconnect ${wallet.name}?`}
        description="Its data is deleted from Dexera now."
      >
        <div className={styles.steps}>
          <LinkedCard wallet={wallet} formed={!going} {...(going && { inked: 0 })} />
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
