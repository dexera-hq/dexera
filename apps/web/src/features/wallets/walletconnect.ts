/**
 * A wallet on another device or in another app, reached through WalletConnect's relay (Reown). It
 * answers the same three requests as one in this browser, and can be asked nothing else: the
 * session is proposed for `personal_sign` alone. Sessions live in memory and end with the dialog.
 */

import type SignClient from "@walletconnect/sign-client";
import { isRecord, problemOf, refusal } from "./problems";
import { type Connector, type Method, type Provider, WALLET_APP } from "./provider";

/** Not a secret: it is in every page that uses it. Reown limits it to the site's own domains. */
const PROJECT_ID = "1d8a755c5be7369f48beb3e6eec9eb3a";
/** Ethereum, which every wallet has, then Arbitrum, where Hyperliquid's deposits come from. */
const CHAINS = ["eip155:1", "eip155:42161"];
const SIGN = "personal_sign" satisfies Method;
const CODE_MS = 20_000;

export type Phone = {
  connector: Connector;
  /** The wallet's own link, to go back to it and sign. Only once it answered. */
  link(): string | null;
  /** Ends the session, whatever came of it. */
  close(): void;
};

/** WalletConnect's own codes for a person who declined. */
const DECLINED: readonly unknown[] = [5000, 5001, 5002];

/** What WalletConnect calls it, as a wallet in this browser would have said it. */
function translated(error: unknown): Error {
  if (!isRecord(error)) return refusal("offline");
  const { code, message } = error;
  if (DECLINED.includes(code)) return refusal("rejected");
  if (typeof message === "string" && /expired/i.test(message)) return refusal("expired");
  const problem = problemOf(error);
  // Its other failures are the relay's, or the network's.
  return refusal(problem === "odd" ? "offline" : problem);
}

/** Nothing is written to the browser: keys and sessions are gone with the page. */
function memory() {
  const items = new Map<string, unknown>();
  return {
    getKeys: async () => [...items.keys()],
    getEntries: async <T>() => [...items] as [string, T][],
    getItem: async <T>(key: string) => items.get(key) as T | undefined,
    setItem: async <T>(key: string, value: T) => void items.set(key, value),
    removeItem: async (key: string) => void items.delete(key),
  };
}

let client: Promise<SignClient> | null = null;
/** The one that is being connected. */
let open: Phone | null = null;

/** The library is only fetched once someone chooses it, and never by the server. */
function load(): Promise<SignClient> {
  if (typeof window === "undefined") return Promise.reject(new Error("No browser"));
  client ??= import("@walletconnect/sign-client")
    .then(({ default: Client }) =>
      Client.init({
        projectId: PROJECT_ID,
        logger: "silent",
        telemetryEnabled: false,
        storage: memory(),
        metadata: {
          name: "Dexera",
          description: "Read-only portfolio.",
          url: window.location.origin,
          icons: [],
        },
      }),
    )
    .catch((error: unknown) => {
      client = null;
      throw error;
    });
  return client;
}

async function within<T>(work: Promise<T>): Promise<T> {
  let timer = 0;
  const late = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(refusal("offline")), CODE_MS);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    window.clearTimeout(timer);
  }
}

type Session = Awaited<ReturnType<Awaited<ReturnType<SignClient["connect"]>>["approval"]>>;

/** An https link, or none: a wallet's other schemes could be anything. */
function safeLink(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** `onCode` gets what the wallet scans or opens. */
export function phone(onCode: (uri: string) => void): Phone {
  let session: Session | null = null;
  let closed = false;
  let chain = "";
  // Rejects what waits on the wallet when the wallet ends the session.
  let left: (error: Error) => void = () => {};
  let unwatch = () => {};

  const end = async (topic: string | undefined) => {
    unwatch();
    try {
      const signer = await load();
      const reason = { code: 6000, message: "User disconnected." };
      if (topic) await signer.disconnect({ topic, reason });
      // Off the relay until a wallet app is chosen again.
      if (open === null) await signer.core.relayer.transportClose();
    } catch {
      // Already gone, or unreachable: it expires by itself.
    }
  };

  const connect = async () => {
    const signer = await within(load());
    const { uri, approval } = await within(
      signer.connect({
        optionalNamespaces: { eip155: { chains: CHAINS, methods: [SIGN], events: [] } },
      }),
    );
    if (!uri) throw refusal("offline");
    if (closed) throw refusal("rejected");
    onCode(uri);
    const given = await approval();
    if (closed) {
      void end(given.topic);
      throw refusal("rejected");
    }
    session = given;
    const deleted = ({ topic }: { topic: string }) => {
      if (topic !== given.topic) return;
      session = null;
      left(refusal("offline"));
    };
    signer.on("session_delete", deleted);
    unwatch = () => signer.off("session_delete", deleted);
    const accounts = Object.values(given.namespaces)
      .flatMap(({ accounts }) => accounts)
      .map((account) => account.split(":"))
      .filter(([space]) => space === "eip155");
    chain = CHAINS.find((known) => accounts.some(([, id]) => known === `eip155:${id}`)) ?? "";
    connector.name = given.peer.metadata.name;
    return accounts.filter(([, id]) => `eip155:${id}` === chain).map(([, , address]) => address);
  };

  const sign = async (params: readonly string[] | undefined) => {
    const signer = await load();
    if (!session) throw refusal("offline");
    const { topic } = session;
    const gone = new Promise<never>((_, reject) => {
      left = reject;
    });
    const request = { method: SIGN, params: [...(params ?? [])] };
    return Promise.race([signer.request<unknown>({ topic, chainId: chain, request }), gone]);
  };

  const provider: Provider = {
    async request({ method, params }) {
      try {
        switch (method) {
          case "eth_requestAccounts":
            return await connect();
          case "eth_chainId":
            return `0x${Number(chain.slice("eip155:".length)).toString(16)}`;
          case "personal_sign":
            return await sign(params);
        }
      } catch (error) {
        throw translated(error);
      }
    },
  };
  const connector: Connector = { ...WALLET_APP, provider };
  const self: Phone = {
    connector,
    link: () => {
      const redirect = session?.peer.metadata.redirect;
      return safeLink(redirect?.universal);
    },
    close: () => {
      closed = true;
      if (open === self) open = null;
      if (client) void end(session?.topic);
      session = null;
      left(refusal("rejected"));
    },
  };
  open = self;
  return self;
}
