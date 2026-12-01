"use client";

import { hexToBytes } from "@noble/hashes/utils.js";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { ACCOUNTS, sign } from "./accounts";
import styles from "./dev-wallet.module.css";

/** What the page asked, until the person answers. */
type Asked = {
  kind: "accounts" | "sign";
  text: string;
  answer: (result: unknown) => void;
  refuse: (code: number) => void;
};

const refusal = (code: number) => Object.assign(new Error("Demo wallet refused"), { code });

const ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#71717a"/><path d="M6 9h12v8H6zM6 9l8-3v3M15 13h1" fill="none" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>',
)}`;

/**
 * A wallet for local development, so connecting one needs no extension. The page finds and asks it
 * as any other (EIP-6963), and the API checks its real signatures. Its window stands for the
 * extension's, with the ways a wallet can fail. Never part of a production build.
 */
export default function DevWallet() {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [open, setOpen] = useState(false);
  const [shared, setShared] = useState<readonly string[]>([ACCOUNTS[0]!.address]);
  const busy = useRef(false);

  useEffect(() => {
    const ask = (kind: Asked["kind"], text: string) =>
      new Promise<unknown>((resolve, reject) => {
        // As wallets do while an earlier request waits.
        if (busy.current) return reject(refusal(-32002));
        busy.current = true;
        const done = () => {
          busy.current = false;
          setOpen(false);
        };
        setAsked({
          kind,
          text,
          answer: (result) => {
            done();
            resolve(result);
          },
          refuse: (code) => {
            done();
            reject(refusal(code));
          },
        });
        setOpen(true);
      });
    const provider = {
      request: async ({ method, params = [] }: { method: string; params?: string[] }) => {
        if (method === "eth_chainId") return "0xa4b1";
        if (method === "eth_requestAccounts") return ask("accounts", "");
        if (method !== "personal_sign") throw refusal(4200);
        const [message = "", address = ""] = params;
        const account = ACCOUNTS.find((item) => item.address === address.toLowerCase());
        if (!account) throw refusal(4100);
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
    const announce = () =>
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
    return () => window.removeEventListener("eip6963:requestProvider", announce);
  }, []);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && asked?.refuse(4001)}>
      <DialogContent
        title="Demo wallet"
        description={asked?.kind === "sign" ? "Sign this message?" : "Share these addresses?"}
      >
        <div className={styles.body}>
          {asked?.kind === "sign" ? (
            <pre className={styles.message} data-sensitive="">
              {asked.text}
            </pre>
          ) : (
            ACCOUNTS.map(({ name, address }) => (
              <Checkbox
                key={address}
                label={name}
                checked={shared.includes(address)}
                onCheckedChange={(checked) =>
                  setShared((list) =>
                    checked === true ? [...list, address] : list.filter((item) => item !== address),
                  )
                }
              />
            ))
          )}
          <div className={styles.actions}>
            <Button type="button" variant="ghost" onClick={() => asked?.refuse(4001)}>
              Reject
            </Button>
            {asked?.kind === "sign" ? (
              <>
                <Button type="button" variant="secondary" onClick={() => asked.answer(false)}>
                  Sign as another account
                </Button>
                <Button type="button" onClick={() => asked.answer(true)}>
                  Sign
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="secondary" onClick={() => asked?.answer([])}>
                  Stay locked
                </Button>
                <Button
                  type="button"
                  disabled={shared.length === 0}
                  onClick={() => asked?.answer(shared)}
                >
                  Share
                </Button>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
