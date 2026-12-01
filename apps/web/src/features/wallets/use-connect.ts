"use client";

import { API_LIMITS, type Wallet } from "@dexera/api-client";
import { useEffect, useRef, useState } from "react";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { leaveIfSignedOut } from "@/lib/login";
import { failureMessage } from "@/lib/web-client";
import { proveWallet } from "./api";
import { type Failure, failureOf } from "./failures";
import { WalletProblem } from "./problems";
import {
  type Connector,
  isWalletApp,
  plainName,
  requestAccounts,
  sameAddress,
  shortAddress,
  WALLET_APP,
  watchConnectors,
} from "./provider";
import type { Wallets } from "./use-wallets";
import { type Phone, phone } from "./walletconnect";

/** The accounts a wallet shared, and the one that is signed with. */
type Shared = { connector: Connector; accounts: readonly string[]; address: string };

export type Step =
  | { at: "choose" }
  | { at: "opening"; connector: Connector }
  | ({ at: "account" | "signing" | "checking" } & Shared)
  | ({ at: "linked"; wallet: Wallet } & Omit<Shared, "address">);

/** How long wallets get to announce themselves before it says there is none. */
const ANNOUNCED_MS = 400;

/** Connecting a wallet, step by step; or with `again`, proving one again. */
export function useConnect(wallets: Wallets, again: Wallet | undefined) {
  const [connectors, setConnectors] = useState<Connector[] | null>(null);
  const [looked, setLooked] = useState(0);
  const [step, setStep] = useState<Step>({ at: "choose" });
  const [failure, setFailure] = useState<Failure | null>(null);
  const limit = useCooldown();
  // The wallet app being connected, and what it scans.
  const remote = useRef<Phone | null>(null);
  const [code, setCode] = useState<string | null>(null);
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
  useEffect(
    () => () => {
      run.current += 1;
      remote.current?.close();
    },
    [],
  );

  const go = (next: Step) => {
    setFailure(null);
    setStep(next);
  };
  const leave = () => {
    remote.current?.close();
    remote.current = null;
    setCode(null);
  };
  const openPhone = () => {
    leave();
    const opened = phone((uri) => {
      if (remote.current === opened) setCode(uri);
    });
    remote.current = opened;
    void open(opened.connector);
  };
  const back = () => {
    run.current += 1;
    leave();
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

  /** Of the accounts the wallet shared, the first that is not connected yet. */
  const nextOf = (accounts: readonly string[], signed: string) => {
    const count = (wallets.list?.length ?? 0) + (wallets.at(signed) ? 0 : 1);
    if (again || count >= API_LIMITS.wallets) return undefined;
    return accounts.find((address) => !sameAddress(address, signed) && !wallets.at(address));
  };

  const open = async (chosen: Connector) => {
    let connector = chosen;
    run.current += 1;
    const mine = run.current;
    go({ at: "opening", connector });
    try {
      const accounts = await requestAccounts(connector.provider);
      if (mine !== run.current) return;
      // A wallet app says its name once it answers.
      const name = plainName(connector.name) || WALLET_APP.name;
      connector = { ...connector, name };
      const wanted = again
        ? accounts.find((address) => sameAddress(address, again.address))
        : (accounts.find((address) => !wallets.at(address)) ?? accounts[0]);
      if (wanted === undefined) {
        leave();
        go({ at: "choose" });
        setFailure({
          title: "Another account is selected",
          hint: `Select ${again ? shortAddress(again.address) : "the account"} in ${connector.name}, then try again.`,
        });
        return;
      }
      go({ at: "account", connector, accounts: again ? [wanted] : accounts, address: wanted });
    } catch (error) {
      if (mine !== run.current) return;
      leave();
      failed(error, connector.name, { at: "choose" });
    }
  };

  const sign = async ({ connector, accounts, address }: Shared) => {
    run.current += 1;
    const mine = run.current;
    const wanted = () => mine === run.current;
    const shared = { connector, accounts, address };
    go({ at: "signing", ...shared });
    try {
      const wallet = await proveWallet(
        connector.provider,
        address,
        again?.name ?? connector.name,
        wanted,
        () => setStep({ at: "checking", ...shared }),
      );
      if (!wallet) return;
      // Linked even if the dialog closed meanwhile, so the page shows it.
      wallets.add(wallet);
      // A signature is all it was for, unless another account is to be signed with.
      if (!nextOf(accounts, wallet.address)) leave();
      if (wanted()) go({ at: "linked", connector, accounts, wallet });
    } catch (error) {
      if (!wanted()) return;
      const gone = error instanceof WalletProblem && error.problem === "offline";
      // A wallet app that left has to be paired again.
      if (gone && isWalletApp(connector)) {
        leave();
        failed(error, connector.name, { at: "choose" });
      } else failed(error, connector.name, { at: "account", ...shared });
    }
  };

  return {
    step,
    connectors,
    /** Looked for wallets more than once. */
    looked: looked > 0,
    look: () => setLooked((count) => count + 1),
    failure,
    limit,
    code,
    /** The wallet app's own link, to go to it and sign. */
    appLink: () => remote.current?.link() ?? null,
    open,
    openApp: openPhone,
    pick: (asked: Shared, address: string) => setStep({ ...asked, at: "account", address }),
    prove: ({ connector, accounts }: Omit<Shared, "address">, address: string) =>
      go({ at: "account", connector, accounts, address }),
    sign,
    back,
    nextOf,
  };
}
