"use client";

import { API_LIMITS, type Wallet } from "@dexera/api-client";
import { ArrowRight01Icon, Wallet01Icon } from "@hugeicons/core-free-icons";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Progress } from "@/components/arc/progress/progress";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { Icon } from "@/components/icon/icon";
import { Loading, LoadingValue, SampleCircle } from "@/components/loading/loading";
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
import { BUSY, type Wallets } from "./use-wallets";
import { BLANK, WalletCard } from "./wallet-card";
import styles from "./wallets.module.css";

type Step =
  | { at: "choose" }
  | { at: "opening"; connector: Connector }
  | { at: "account"; connector: Connector; accounts: string[]; address: string }
  | { at: "signing" | "checking"; connector: Connector; accounts: string[]; address: string }
  | { at: "linked"; connector: Connector; wallet: Wallet };

/** How long wallets get to announce themselves before it says there is none. */
const ANNOUNCED_MS = 400;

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
  const reduced = useReducedMotion();
  return (
    // The same logo in the list and on the card, so it flies from one to the other.
    <motion.span
      className={styles.logo}
      {...(reduced ? {} : { layoutId: `wallet-logo-${connector.id}` })}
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
function StepCard({
  step,
  again,
  wallets,
  troubled,
}: {
  step: Step;
  again: Wallet | undefined;
  wallets: Wallets;
  troubled: boolean;
}) {
  const connector = "connector" in step ? step.connector : null;
  const linked = step.at === "linked" ? step.wallet : null;
  const full = linked?.address ?? ("address" in step ? step.address : again?.address);
  const address = full === undefined ? null : shortAddress(full);
  const state = linked && wallets.wallets?.find(({ wallet }) => wallet.id === linked.id);
  const name = linked?.name ?? connector?.name ?? again?.name ?? "Your wallet";
  const signature =
    step.at === "signing"
      ? "asked"
      : step.at === "checking" || step.at === "linked"
        ? "given"
        : "none";
  return (
    <WalletCard
      seed={address ?? BLANK}
      // Flat until an address is known, and again when the wallet or Dexera refuses.
      formed={step.at === "opening" || (address !== null && !troubled)}
      waiting={step.at === "opening" || step.at === "signing" || step.at === "checking"}
      signature={signature}
      inked={state?.wallet.sync?.progress_pct ?? 0}
      top={
        <>
          <span className={styles.cardName}>
            {connector && <WalletIcon connector={connector} />}
            <span className={styles.connectorName}>{name}</span>
          </span>
          <span className={styles.cardNote}>Read-only</span>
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
  const [at, setAt] = useState<Step["at"]>("choose");
  return (
    <Dialog open={connecting !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={TITLES[at]}
        {...(at === "choose" && { description: "Can't trade, move funds or see your keys." })}
        {...(at !== "choose" && { "aria-describedby": undefined })}
      >
        <Steps
          key={session}
          again={shown.again}
          wallets={wallets}
          onStep={setAt}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

function Steps({
  again,
  wallets,
  onStep,
  onClose,
}: {
  again: Wallet | undefined;
  wallets: Wallets;
  onStep: (at: Step["at"]) => void;
  onClose: () => void;
}) {
  const [connectors, setConnectors] = useState<Connector[] | null>(null);
  const [looked, setLooked] = useState(0);
  const [step, setStep] = useState<Step>({ at: "choose" });
  const [failure, setFailure] = useState<Failure | null>(null);
  const limit = useCooldown();
  // Counts what was started: an answer to anything but the latest comes too late.
  const run = useRef(0);

  // Looks again when `looked` changes. A wallet may announce itself a moment late.
  useEffect(() => {
    let settled = false;
    let found: Connector[] = [];
    const tell = () => {
      if (settled || found.length > 0) setConnectors(found);
    };
    const stop = watchConnectors((list) => {
      found = list;
      tell();
    });
    const timer = window.setTimeout(() => {
      settled = true;
      tell();
    }, ANNOUNCED_MS);
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, [looked]);
  useEffect(() => onStep(step.at), [step.at, onStep]);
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
      if (wanted()) go({ at: "linked", connector, wallet });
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

  const content = () => {
    switch (step.at) {
      case "choose":
        return (
          <div className={styles.steps}>
            {problem}
            {connectors === null ? (
              <Loading
                loading
                label="Looking for wallets"
                sample={
                  <div className={styles.connector}>
                    <SampleCircle size={32} />
                    <span>Filler wallet</span>
                  </div>
                }
              >
                {() => null}
              </Loading>
            ) : connectors.length === 0 ? (
              <NoWallet onLook={() => setLooked((count) => count + 1)} looked={looked > 0} />
            ) : (
              // Outside the skeleton, whose reveal would hold back the flying logo.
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
            title={`Open ${step.connector.name}`}
            hint="Let this site see your address."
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
            <p className={styles.note}>Signing is free, moves no funds and grants no permission.</p>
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
        return <Waiting title={`Sign in ${step.connector.name}`} onBack={back} />;
      case "checking":
        return <Waiting title="Checking the signature" />;
      case "linked":
        return <Linked wallet={step.wallet} wallets={wallets} onClose={onClose} />;
    }
  };

  return (
    <div className={styles.steps}>
      <StepCard step={step} again={again} wallets={wallets} troubled={failure !== null} />
      {content()}
    </div>
  );
}

/** The day, where the person is. Only ever shown after a click. */
const dayOf = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function NoWallet({ onLook, looked }: { onLook: () => void; looked: boolean }) {
  return (
    <div className={styles.steps}>
      <div>
        <p className={styles.lead}>No wallet found in this browser</p>
        <p className={styles.note}>
          Turn on a wallet extension, or open this link in your wallet app's browser.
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

function Waiting({ title, hint, onBack }: { title: string; hint?: string; onBack?: () => void }) {
  return (
    <div className={styles.steps}>
      <div>
        <div role="status">
          <p className={styles.lead}>{title}</p>
          {hint && <p className={styles.note}>{hint}</p>}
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
  if (accounts.length === 1) {
    const name = connected(address);
    return name ? <p className={styles.note}>Connected as {name}</p> : null;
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
        <div>
          <p role="status" className={styles.lead}>
            {sync.empty ? "No Hyperliquid history yet" : "History read"}
          </p>
          {!sync.empty && sync.from_ms !== null && (
            <p className={styles.note}>Since {dayOf(sync.from_ms)}</p>
          )}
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
      {!failed && !sync?.complete && state?.reading === "waiting" && (
        <p role="status" className={styles.note}>
          {BUSY}
        </p>
      )}
    </div>
  );
}
