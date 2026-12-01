"use client";

import type { Wallet } from "@dexera/api-client";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUpRight01Icon,
  RefreshIcon,
  SecurityCheckIcon,
  Tick02Icon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useEffectEvent } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Progress } from "@/components/arc/progress/progress";
import { Icon } from "@/components/icon/icon";
import { Loading, LoadingValue } from "@/components/loading/loading";
import { failureMessage } from "@/lib/web-client";
import cards from "./card.module.css";
import { Code } from "./code";
import codes from "./code.module.css";
import { Action, AppLink, CopyAction, Dock, useCopy } from "./dock";
import { type Connector, shortAddress } from "./provider";
import type { Step } from "./use-connect";
import { BUSY, type Wallets } from "./use-wallets";
import { BLANK, MiniCard, WalletCard } from "./wallet-card";
import styles from "./wallets.module.css";

/** How long a signed card stays before the next account to sign with takes its place. */
const SIGNED_MS = 1_800;

export function WalletIcon({ connector }: { connector: Connector }) {
  const reduced = useReducedMotion();
  return (
    // The same logo in the list and on the card, so it flies from one to the other.
    <motion.span
      className={styles.logo}
      {...(reduced ? {} : { layoutId: `wallet-logo-${connector.id}` })}
      // Only then: a dialog that grows or shrinks around it is no reason to move.
      layoutDependency={null}
      transition={motionTokens.spring.smooth}
    >
      {connector.icon ? (
        // An `img` runs no script an SVG may hold.
        <img src={connector.icon} alt="" width={24} height={24} draggable={false} />
      ) : (
        <Icon icon={Wallet01Icon} size={20} />
      )}
    </motion.span>
  );
}

/** What the card shows at each step: whose it is, how far it is proven, how much was read. */
export function StepCard({
  step,
  again,
  wallets,
  troubled,
  onSign,
}: {
  step: Step;
  again: Wallet | undefined;
  wallets: Wallets;
  troubled: boolean;
  /** Signs on the card's line. */
  onSign: (() => void) | undefined;
}) {
  const connector = "connector" in step ? step.connector : null;
  const linked = step.at === "linked" ? step.wallet : null;
  const full = linked?.address ?? ("address" in step ? step.address : again?.address);
  const address = full === undefined ? null : shortAddress(full);
  const state = linked && wallets.of(linked.id);
  const name = linked?.name ?? connector?.name ?? again?.name ?? "Your wallet";
  const signature =
    step.at === "signing" || step.at === "account"
      ? "asked"
      : step.at === "checking" || step.at === "linked"
        ? "given"
        : "none";
  return (
    <WalletCard
      seed={address ?? connector?.name ?? BLANK}
      // Flat until an address is known, and again when the wallet or Dexera refuses.
      formed={step.at === "opening" || (address !== null && !troubled)}
      waiting={step.at === "opening" || step.at === "signing" || step.at === "checking"}
      signature={signature}
      signing={step.at === "account"}
      onSign={onSign}
      inked={state?.wallet.sync?.progress_pct ?? 0}
      top={
        <>
          <span className={styles.cardName}>
            {connector && <WalletIcon connector={connector} />}
            <span className={cards.name}>{name}</span>
          </span>
          <span className={styles.cardNote}>
            {state?.wallet.sync?.complete && state.wallet.sync.empty
              ? "No Hyperliquid history yet"
              : "Read-only"}
          </span>
        </>
      }
      foot={
        address ? (
          <span className={styles.address} data-sensitive="">
            {address}
          </span>
        ) : (
          step.at === "opening" && (
            <span>
              <LoadingValue width="12ch" />
            </span>
          )
        )
      }
    />
  );
}

/** What a wallet app scans, or on the phone it is on, opens. */
export function Scan({ code, onBack }: { code: string | null; onBack: () => void }) {
  const copy = useCopy(() => code ?? "");
  return (
    <div className={styles.steps}>
      <p role="status" className={styles.caption}>
        Scan with your wallet app
      </p>
      <Loading
        loading={code === null}
        label="Making the code"
        sample={<div skullet-block="" className={codes.sample} />}
      >
        {() => code && <Code value={code} copied={copy.copied} onCopy={copy.copy} />}
      </Loading>
      <Dock>
        <Action label="Cancel" icon={ArrowLeft01Icon} onPress={onBack} />
        {code && (
          <>
            <AppLink href={code} icon={ArrowUpRight01Icon} label="Open wallet app" />
            <CopyAction label="Copy code" state={copy} />
          </>
        )}
      </Dock>
      <a
        href="/licenses/walletconnect.txt"
        target="_blank"
        rel="noreferrer"
        className={styles.secured}
      >
        <Icon icon={SecurityCheckIcon} size={14} />
        Secured by Reown
      </a>
    </div>
  );
}

export function Waiting({
  title,
  hint,
  link = null,
  onBack,
}: {
  title: string;
  hint?: string;
  /** Opens the wallet app. */
  link?: string | null;
  onBack?: () => void;
}) {
  return (
    <div className={styles.steps}>
      <div role="status" className={styles.said}>
        <p className={styles.lead}>{title}</p>
        {hint && <p className={styles.caption}>{hint}</p>}
      </div>
      {onBack && (
        <Dock>
          <Action label="Cancel" icon={ArrowLeft01Icon} onPress={onBack} />
          {link && <AppLink href={link} icon={ArrowUpRight01Icon} label="Open wallet app" />}
        </Dock>
      )}
    </div>
  );
}

export function Accounts({
  accounts,
  address,
  wallets,
  onPick,
}: {
  accounts: readonly string[];
  address: string;
  wallets: Wallets;
  onPick: (address: string) => void;
}) {
  const connected = (item: string) => wallets.at(item)?.wallet.name;
  const text = (item: string): ReactNode => (
    <>
      <MiniCard seed={shortAddress(item)} />
      <span className={styles.address} data-sensitive="">
        {shortAddress(item)}
      </span>
      {connected(item) && <span className={styles.note}>Connected as {connected(item)}</span>}
    </>
  );
  if (accounts.length === 1) {
    const name = connected(address);
    return name ? <p className={styles.caption}>Connected as {name}</p> : null;
  }
  return (
    <fieldset className={styles.accounts}>
      <legend className={styles.lead}>Choose an account</legend>
      {accounts.map((item) => (
        <label key={item} className={styles.account}>
          <input
            type="radio"
            name="account"
            checked={item === address}
            onChange={() => onPick(item)}
          />
          {text(item)}
        </label>
      ))}
    </fieldset>
  );
}

export function Linked({
  wallet,
  wallets,
  next,
  onNext,
  onClose,
}: {
  wallet: Wallet;
  wallets: Wallets;
  /** Another account to connect, which follows by itself. */
  next: string | undefined;
  onNext: (address: string) => void;
  onClose: () => void;
}) {
  const state = wallets.of(wallet.id);
  const sync = state?.wallet.sync;
  const failed = state?.reading === "failed";
  const advance = useEffectEvent(() => {
    if (next !== undefined) onNext(next);
  });
  const follows = next !== undefined && !failed;
  useEffect(() => {
    if (!follows) return;
    const timer = window.setTimeout(advance, SIGNED_MS);
    return () => window.clearTimeout(timer);
  }, [follows]);
  return (
    <div className={styles.steps}>
      {failed ? (
        <Alert tone="warning" title="Connected, but its history couldn't be read yet">
          {state.error === undefined
            ? "Try again in a moment."
            : failureMessage(state.error, "Try again in a moment.")}
        </Alert>
      ) : sync?.complete ? (
        // The card says it: all inked, or that there is nothing. This is for who can't see it.
        <p role="status" className={styles.hidden}>
          {sync.empty ? "No history" : "History read"}
        </p>
      ) : (
        <div className={styles.hidden}>
          <Progress value={sync?.progress_pct ?? 0} label="Reading Hyperliquid history" />
        </div>
      )}
      <Dock>
        {failed && (
          <Action
            label="Try again"
            icon={RefreshIcon}
            onPress={() => void wallets.read(wallet.id)}
          />
        )}
        <Action label="Done" icon={Tick02Icon} main={next === undefined} onPress={onClose} />
        {next !== undefined && (
          <Action label="Next account" icon={ArrowRight01Icon} main onPress={() => onNext(next)} />
        )}
      </Dock>
      {!failed && !sync?.complete && state?.reading === "waiting" && (
        <p role="status" className={styles.note}>
          {BUSY}
        </p>
      )}
    </div>
  );
}
