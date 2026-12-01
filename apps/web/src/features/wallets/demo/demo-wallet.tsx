"use client";

import {
  ArrowDataTransferHorizontalIcon,
  Cancel01Icon,
  CodeIcon,
  MoneySend01Icon,
  SignatureIcon,
  SquareLock02Icon,
  Tick02Icon,
  UserSwitchIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
import { hexToBytes } from "@noble/hashes/utils.js";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/icon/icon";
import { Action, Dock } from "../dock";
import { refusal } from "../problems";
import { ANNOUNCE, REQUEST, shortAddress } from "../provider";
import { currentStage, watchStage } from "../stage";
import { WalletCard } from "../wallet-card";
import { ACCOUNTS, sign } from "./accounts";
import styles from "./demo-wallet.module.css";
import { readMessage } from "./message";

type Refusal = Parameters<typeof refusal>[0];

/** What the page asked, until the person answers. */
type Asked = {
  kind: "accounts" | "sign";
  text: string;
  answer: (result: unknown) => void;
  refuse: (problem: Refusal) => void;
};

const ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#71717a"/><path d="M6 9h12v8H6zM6 9l8-3v3M15 13h1" fill="none" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>',
)}`;

/**
 * A wallet for local development, so connecting one needs no extension. The page finds and asks it
 * as any other (EIP-6963), and the API checks its real signatures. Its steps of the dialog
 * stand for the extension's window, with the ways a wallet can fail. Never part of a production build.
 */
export default function DemoWallet() {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [shared, setShared] = useState<readonly string[]>([ACCOUNTS[0]!.address]);
  const busy = useRef(false);

  useEffect(() => {
    const ask = (kind: Asked["kind"], text: string) =>
      new Promise<unknown>((resolve, reject) => {
        // As wallets do while an earlier request waits.
        if (busy.current) return reject(refusal("pending"));
        busy.current = true;
        const done = () => {
          busy.current = false;
          setAsked(null);
        };
        setAsked({
          kind,
          text,
          answer: (result) => {
            done();
            resolve(result);
          },
          refuse: (problem) => {
            done();
            reject(refusal(problem));
          },
        });
      });
    const provider = {
      request: async ({ method, params = [] }: { method: string; params?: string[] }) => {
        if (method === "eth_chainId") return "0xa4b1";
        if (method === "eth_requestAccounts") return ask("accounts", "");
        if (method !== "personal_sign") throw refusal("unsupported");
        const [message = "", address = ""] = params;
        const account = ACCOUNTS.find((item) => item.address === address.toLowerCase());
        if (!account) throw refusal("unauthorized");
        const bytes = hexToBytes(message.slice(2));
        const other = ACCOUNTS.find((item) => item !== account)!;
        const right = await ask("sign", new TextDecoder().decode(bytes));
        return sign(right ? account : other, bytes);
      },
    };
    const detail = Object.freeze({
      info: Object.freeze({
        uuid: "5b0f7c1e-6d0a-4d53-9a44-0f6c8b8d3e21",
        name: "Demo wallet",
        icon: ICON,
        rdns: "localhost.demo",
      }),
      provider: Object.freeze(provider),
    });
    const announce = () => window.dispatchEvent(new CustomEvent(ANNOUNCE, { detail }));
    window.addEventListener(REQUEST, announce);
    announce();
    return () => window.removeEventListener(REQUEST, announce);
  }, []);

  // The dialog's step was left: nobody is there to answer.
  const stage = useSyncExternalStore(watchStage, currentStage, () => null);
  const shown = useRef(false);
  useEffect(() => {
    if (stage && asked) shown.current = true;
    else if (shown.current) {
      shown.current = false;
      asked?.refuse("rejected");
    }
  }, [stage, asked]);

  if (!asked || !stage) return null;
  return createPortal(
    asked.kind === "sign" ? (
      <Sign asked={asked} />
    ) : (
      <Share asked={asked} shared={shared} onShare={setShared} />
    ),
    stage,
  );
}

function Share({
  asked,
  shared,
  onShare,
}: {
  asked: Asked;
  shared: readonly string[];
  onShare: (shared: readonly string[]) => void;
}) {
  return (
    <div className={styles.step} data-asks="accounts">
      <p className={styles.title}>Choose accounts to share</p>
      <fieldset className={styles.accounts} aria-label="Accounts">
        {ACCOUNTS.map(({ name, address }) => {
          const on = shared.includes(address);
          return (
            <div key={address} className={styles.account} data-on={on || undefined}>
              <WalletCard
                seed={shortAddress(address)}
                formed={on}
                inked={on ? 100 : 0}
                foot={
                  <span className={styles.name}>
                    {name}
                    <span data-sensitive="">{shortAddress(address)}</span>
                  </span>
                }
              />
              <span className={styles.tick}>{on && <Icon icon={Tick02Icon} size={14} />}</span>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-label={name}
                className={styles.pick}
                onClick={() =>
                  onShare(on ? shared.filter((item) => item !== address) : [...shared, address])
                }
              />
            </div>
          );
        })}
      </fieldset>
      <Dock>
        <Action label="Reject" icon={Cancel01Icon} onPress={() => asked.refuse("rejected")} />
        <Action label="Stay locked" icon={SquareLock02Icon} onPress={() => asked.answer([])} />
        <Action
          label="Share"
          icon={Tick02Icon}
          main
          disabled={shared.length === 0}
          onPress={() => asked.answer(shared)}
        />
      </Dock>
    </div>
  );
}

function Sign({ asked }: { asked: Asked }) {
  const [whole, setWhole] = useState(false);
  const message = readMessage(asked.text);
  return (
    <div className={styles.step} data-asks="sign">
      {message && !whole ? (
        <div className={styles.letter}>
          <p className={styles.title}>
            Link to <span data-sensitive="">@{message.username ?? "you"}</span>
          </p>
          <ul className={styles.terms}>
            <li>
              <Icon icon={ViewIcon} size={18} /> View portfolio
            </li>
            <li data-off="">
              <Icon icon={ArrowDataTransferHorizontalIcon} size={18} />{" "}
              <span className={styles.hidden}>Not allowed: </span>
              <s>Trade</s>
            </li>
            <li data-off="">
              <Icon icon={MoneySend01Icon} size={18} />{" "}
              <span className={styles.hidden}>Not allowed: </span>
              <s>Move funds</s>
            </li>
          </ul>
          <p className={styles.facts}>
            <span>{message.site}</span>
            <span>{message.network}</span>
            {message.minutes !== null && <span>{message.minutes} min</span>}
          </p>
        </div>
      ) : (
        <pre className={styles.message} data-sensitive="">
          {asked.text}
        </pre>
      )}
      <Dock>
        <Action label="Reject" icon={Cancel01Icon} onPress={() => asked.refuse("rejected")} />
        <Action
          label="Sign as another account"
          icon={UserSwitchIcon}
          onPress={() => asked.answer(false)}
        />
        {message && (
          <Action
            label={whole ? "Show summary" : "Show whole message"}
            icon={whole ? ViewIcon : CodeIcon}
            onPress={() => setWhole(!whole)}
          />
        )}
        <Action label="Sign" icon={SignatureIcon} main onPress={() => asked.answer(true)} />
      </Dock>
    </div>
  );
}
