/**
 * A wallet on another device or in another app, reached through WalletConnect's relay (Reown). It
 * answers the same three requests as one in this browser, and can be asked nothing else: the
 * session is proposed for `personal_sign` alone. Sessions live in memory and end with the dialog.
 */

import type SignClient from "@walletconnect/sign-client";
import type { Connector, Provider } from "./provider";

/** Not a secret: it is in every page that uses it. Reown limits it to the site's own domains. */
const PROJECT_ID = "1d8a755c5be7369f48beb3e6eec9eb3a";
/** Ethereum, which every wallet has, then Arbitrum, where Hyperliquid's deposits come from. */
const CHAINS = ["eip155:1", "eip155:42161"];
const METHODS = ["personal_sign"];
const CODE_MS = 20_000;

export type Phone = {
  connector: Connector;
  /** The wallet's own link, to go back to it and sign. Only once it answered. */
  link(): string | null;
  /** Ends the session, whatever came of it. */
  close(): void;
};

const refusal = (code: number) => Object.assign(new Error("refused"), { code });

/** EIP-1193's code for what WalletConnect calls it. */
function translated(error: unknown): Error {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  if (code === 4001 || code === 5000 || code === 5001 || code === 5002) return refusal(4001);
  if (typeof message === "string" && /expired/i.test(message)) return refusal(-32003);
  if (code === 4100 || code === 4200 || code === -32601) return refusal(code);
  return refusal(4900);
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
          description: "Read-only. Can't trade or move funds.",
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
    timer = window.setTimeout(() => reject(refusal(4900)), CODE_MS);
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
        optionalNamespaces: { eip155: { chains: CHAINS, methods: METHODS, events: [] } },
      }),
    );
    if (!uri) throw refusal(4900);
    if (closed) throw refusal(4001);
    onCode(uri);
    const given = await approval();
    if (closed) {
      void end(given.topic);
      throw refusal(4001);
    }
    session = given;
    const deleted = ({ topic }: { topic: string }) => {
      if (topic !== given.topic) return;
      session = null;
      left(refusal(4900));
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
    if (!session) throw refusal(4900);
    const { topic } = session;
    const gone = new Promise<never>((_, reject) => {
      left = reject;
    });
    const request = { method: "personal_sign", params: [...(params ?? [])] };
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
  const connector: Connector = { id: "walletconnect", name: "Wallet app", provider };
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
      left(refusal(4001));
    },
  };
  open = self;
  return self;
}
