"use client";

import { API_LIMITS, type Wallet } from "@dexera/api-client";
import { ArrowRight01Icon, CheckmarkCircle02Icon, Wallet01Icon } from "@hugeicons/core-free-icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Progress } from "@/components/arc/progress/progress";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { Icon } from "@/components/icon/icon";
import { leaveIfSignedOut } from "@/lib/login";
import { failureMessage } from "@/lib/web-client";
import { proveWallet } from "./api";
import { type Failure, failureOf } from "./failures";
import {
  type Connector,
  plainName,
  requestAccounts,
  sameAddress,
  shortAddress,
  watchConnectors,
} from "./provider";
import type { Wallets } from "./use-wallets";
import styles from "./wallets.module.css";

type Step =
  | { at: "choose" }
  | { at: "opening"; connector: Connector }
  | { at: "account"; connector: Connector; accounts: string[]; address: string }
  | { at: "signing" | "checking"; connector: Connector; accounts: string[]; address: string }
  | { at: "linked"; wallet: Wallet };

/** What the dialog is for: a new wallet, or proving one again. */
export type Connecting = { again?: Wallet };

const TITLES: Record<Step["at"], string> = {
  choose: "Connect a wallet",
  opening: "Connect a wallet",
  account: "Prove it's yours",
  signing: "Prove it's yours",
  checking: "Prove it's yours",
  linked: "Wallet connected",
};

function WalletIcon({ connector }: { connector: Connector }) {
  return (
    <span className={styles.logo}>
      {connector.icon ? (
        // An `img` runs no script an SVG may hold.
        <img src={connector.icon} alt="" width={24} height={24} draggable={false} />
      ) : (
        <Icon icon={Wallet01Icon} size={20} />
      )}
    </span>
  );
}

/** Copies this page's address, for opening it in a wallet app's own browser. */
function CopyLink() {
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setSaid("Link copied");
    } catch {
      setSaid("Copy the address from your browser's bar.");
    }
  };
  return (
    <>
      <Button type="button" variant="secondary" onClick={() => void copy()}>
        Copy link
      </Button>
      <span role="status" className={styles.note}>
        {said}
      </span>
    </>
  );
}

/** Connects a wallet step by step: choose one, allow its address, sign, read its history. */
export function ConnectDialog({
  connecting,
  wallets,
  onClose,
}: {
  /** Null while closed. */
  connecting: Connecting | null;
  wallets: Wallets;
  onClose: () => void;
}) {
  // What it was opened for stays while it leaves.
  const [shown, setShown] = useState<Connecting>({});
  const [session, setSession] = useState(0);
  const [seen, setSeen] = useState<Connecting | null>(null);
  if (connecting !== seen) {
    setSeen(connecting);
    if (connecting) {
      setShown(connecting);
      setSession(session + 1);
    }
  }
  const [title, setTitle] = useState(TITLES.choose);
  return (
    <Dialog open={connecting !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={title}
        description="Read-only. Dexera can't trade, move funds or see your keys."
      >
        <Steps
          key={session}
          again={shown.again}
          wallets={wallets}
          onTitle={setTitle}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

function Steps({
  again,
  wallets,
  onTitle,
  onClose,
}: {
  again: Wallet | undefined;
  wallets: Wallets;
  onTitle: (title: string) => void;
  onClose: () => void;
}) {
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [looked, setLooked] = useState(0);
  const [step, setStep] = useState<Step>({ at: "choose" });
  const [failure, setFailure] = useState<Failure | null>(null);
  const limit = useCooldown();
  // Counts what was started: an answer to anything but the latest comes too late.
  const run = useRef(0);

  // Looks again when `looked` changes.
  useEffect(() => watchConnectors(setConnectors), [looked]);
  useEffect(() => onTitle(TITLES[step.at]), [step.at, onTitle]);
  useEffect(
    () => () => {
      run.current += 1;
    },
    [],
  );

  const go = (next: Step) => {
    setFailure(null);
    setStep(next);
  };
  const back = () => {
    run.current += 1;
    go({ at: "choose" });
  };
  const failed = (error: unknown, name: string, next: Step) => {
    if (leaveIfSignedOut(error)) return;
    setStep(next);
    if (limit.holdFor(error)) return;
    setFailure(
      failureOf(error, name) ?? { title: "That didn't work", hint: failureMessage(error) },
    );
  };

  const open = async (connector: Connector) => {
    run.current += 1;
    const mine = run.current;
    go({ at: "opening", connector });
    try {
      const accounts = await requestAccounts(connector.provider);
      if (mine !== run.current) return;
      const linked = (address: string) =>
        wallets.wallets?.some(({ wallet }) => sameAddress(wallet.address, address)) ?? false;
      const wanted = again
        ? accounts.find((address) => sameAddress(address, again.address))
        : (accounts.find((address) => !linked(address)) ?? accounts[0]);
      if (wanted === undefined) {
        go({ at: "choose" });
        setFailure({
          title: "Another account is selected",
          hint: `Select ${again ? shortAddress(again.address) : "the account"} in ${connector.name}, then try again.`,
        });
        return;
      }
      go({ at: "account", connector, accounts: again ? [wanted] : accounts, address: wanted });
    } catch (error) {
      if (mine === run.current) failed(error, connector.name, { at: "choose" });
    }
  };

  const sign = async (asked: Extract<Step, { at: "account" }>) => {
    run.current += 1;
    const mine = run.current;
    const { connector, accounts, address } = asked;
    const wanted = () => mine === run.current;
    go({ at: "signing", connector, accounts, address });
    try {
      const wallet = await proveWallet(
        connector.provider,
        address,
        again?.name ?? (plainName(connector.name, API_LIMITS.wallet_name_chars) || "Wallet"),
        wanted,
        () => setStep({ at: "checking", connector, accounts, address }),
      );
      if (!wallet) return;
      // Linked even if the dialog closed meanwhile, so the page shows it.
      wallets.add(wallet);
      if (wanted()) go({ at: "linked", wallet });
    } catch (error) {
      if (wanted()) failed(error, connector.name, asked);
    }
  };

  const problem = (
    <>
      {failure && (
        <Alert tone="warning" title={failure.title}>
          {failure.hint}
        </Alert>
      )}
      <CooldownNotice cooldown={limit.cooldown} ended={limit.ended} />
    </>
  );

  switch (step.at) {
    case "choose":
      return (
        <div className={styles.steps}>
          {problem}
          {connectors.length === 0 ? (
            <NoWallet onLook={() => setLooked((count) => count + 1)} looked={looked > 0} />
          ) : (
            <ul className={styles.connectors} aria-label="Wallets in this browser">
              {connectors.map((connector) => (
                <li key={connector.id}>
                  <button
                    type="button"
                    className={styles.connector}
                    onClick={() => void open(connector)}
                  >
                    <WalletIcon connector={connector} />
                    <span className={styles.connectorName}>{connector.name}</span>
                    <Icon icon={ArrowRight01Icon} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    case "opening":
      return (
        <Waiting
          connector={step.connector}
          title={`Open ${step.connector.name}`}
          hint="Unlock it if it asks, and allow this site to see your address."
          onBack={back}
        />
      );
    case "account":
      return (
        <div className={styles.steps}>
          {problem}
          <Accounts
            accounts={step.accounts}
            address={step.address}
            wallets={wallets}
            onPick={(address) => setStep({ ...step, address })}
          />
          <p className={styles.note}>
            {step.connector.name} will show a message to sign. It costs nothing, moves no funds and
            grants no permission.
          </p>
          <div className={styles.actions}>
            <Button type="button" variant="secondary" onClick={back}>
              Back
            </Button>
            <Button
              type="button"
              disabled={limit.cooldown !== null}
              onClick={() => void sign(step)}
            >
              Sign message
            </Button>
          </div>
        </div>
      );
    case "signing":
      return (
        <Waiting
          connector={step.connector}
          title={`Sign in ${step.connector.name}`}
          hint="Read the message and sign it. If you leave, the signature is not used."
          onBack={back}
        />
      );
    case "checking":
      return (
        <Waiting
          connector={step.connector}
          title="Checking the signature"
          hint="This takes a moment."
        />
      );
    case "linked":
      return <Linked wallet={step.wallet} wallets={wallets} onClose={onClose} />;
  }
}

function NoWallet({ onLook, looked }: { onLook: () => void; looked: boolean }) {
  return (
    <div className={styles.steps}>
      <div>
        <p className={styles.lead}>No wallet found in this browser</p>
        <p className={styles.note}>
          On a computer, install or turn on a wallet extension and look again. On a phone, copy this
          link and open it in your wallet app's own browser.
        </p>
      </div>
      <div className={styles.actions}>
        <CopyLink />
        <Button type="button" onClick={onLook}>
          Look again
        </Button>
      </div>
      <span role="status" className={styles.hidden}>
        {looked ? "Still no wallet found" : ""}
      </span>
    </div>
  );
}

function Waiting({
  connector,
  title,
  hint,
  onBack,
}: {
  connector: Connector;
  title: string;
  hint: string;
  onBack?: () => void;
}) {
  return (
    <div className={styles.steps}>
      <div className={styles.waiting}>
        <span className={styles.pulse}>
          <WalletIcon connector={connector} />
        </span>
        <div role="status">
          <p className={styles.lead}>{title}</p>
          <p className={styles.note}>{hint}</p>
        </div>
      </div>
      {onBack && (
        <div className={styles.actions}>
          <Button type="button" variant="secondary" onClick={onBack}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}

function Accounts({
  accounts,
  address,
  wallets,
  onPick,
}: {
  accounts: string[];
  address: string;
  wallets: Wallets;
  onPick: (address: string) => void;
}) {
  const connected = (item: string) =>
    wallets.wallets?.find(({ wallet }) => sameAddress(wallet.address, item))?.wallet.name;
  const text = (item: string): ReactNode => (
    <>
      <span className={styles.address} data-sensitive="">
        {shortAddress(item)}
      </span>
      {connected(item) && <span className={styles.note}>Connected as {connected(item)}</span>}
    </>
  );
  if (accounts.length === 1) return <p className={styles.account}>{text(address)}</p>;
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

function Linked({
  wallet,
  wallets,
  onClose,
}: {
  wallet: Wallet;
  wallets: Wallets;
  onClose: () => void;
}) {
  const state = wallets.wallets?.find((item) => item.wallet.id === wallet.id);
  const sync = state?.wallet.sync;
  const failed = state?.reading === "failed";
  return (
    <div className={styles.steps}>
      {failed ? (
        <Alert tone="warning" title="Connected, but its history couldn't be read yet">
          {state.error === undefined
            ? "Try again in a moment."
            : failureMessage(state.error, "Try again in a moment.")}
        </Alert>
      ) : sync?.complete ? (
        <div className={styles.waiting}>
          <Icon icon={CheckmarkCircle02Icon} size={24} />
          <p role="status" className={styles.lead}>
            {sync.empty ? "This address has no Hyperliquid history yet" : "History read"}
          </p>
        </div>
      ) : (
        <Progress value={sync?.progress_pct ?? 0} label="Reading Hyperliquid history" showValue />
      )}
      <div className={styles.actions}>
        {failed && (
          <Button type="button" variant="secondary" onClick={() => void wallets.read(wallet.id)}>
            Try again
          </Button>
        )}
        <Button type="button" onClick={onClose}>
          Done
        </Button>
      </div>
      {!failed && !sync?.complete && (
        <p className={styles.note}>
          {state?.reading === "waiting"
            ? "Hyperliquid is busy. Reading goes on by itself within a minute or two."
            : "You can close this. Reading goes on while the page is open."}
        </p>
      )}
    </div>
  );
}
