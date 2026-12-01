/**
 * Wallets in this browser: how they are found (EIP-6963, then `window.ethereum`) and the only
 * three things ever asked of one. All of it comes from extensions, so all of it is untrusted.
 */

/** Dexera reads an address, a chain id and a signature over a plain message, and nothing else. */
type Method = "eth_requestAccounts" | "eth_chainId" | "personal_sign";

export type Provider = {
  request(call: { method: Method; params?: readonly string[] }): Promise<unknown>;
};

/** A wallet someone can choose. */
export type Connector = { id: string; name: string; icon?: string; provider: Provider };

const ANNOUNCE = "eip6963:announceProvider";
const REQUEST = "eip6963:requestProvider";
const MAX_CONNECTORS = 20;
const MAX_ICON_CHARS = 100_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An image inlined as data. A wallet cannot make the page fetch anything. */
const ICON = /^data:image\/(?:png|webp|jpeg|gif|svg\+xml)[;,]/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isProvider = (value: unknown): value is Provider =>
  isRecord(value) && typeof value.request === "function";

/** A wallet's name as the API takes one: one line without control characters, within `max`. */
export function plainName(value: unknown, max: number): string {
  const text = typeof value === "string" ? value.toWellFormed() : "";
  const line = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ");
  return Array.from(line.trim()).slice(0, max).join("").trim();
}

/** What a wallet announced, or null when it is malformed. */
export function announced(detail: unknown): Connector | null {
  if (!isRecord(detail) || !isRecord(detail.info) || !isProvider(detail.provider)) return null;
  const { uuid, icon } = detail.info;
  const name = plainName(detail.info.name, 40);
  if (typeof uuid !== "string" || !UUID.test(uuid) || !name) return null;
  const shown = typeof icon === "string" && icon.length <= MAX_ICON_CHARS && ICON.test(icon);
  return { id: uuid, name, provider: detail.provider, ...(shown ? { icon } : {}) };
}

/**
 * Adds an announcement. A repeated id with another provider is one wallet posing as another
 * (EIP-6963), and neither can be told from the other, so both go.
 */
export function withAnnounced(
  known: ReadonlyMap<string, Connector | null>,
  next: Connector,
): ReadonlyMap<string, Connector | null> {
  const before = known.get(next.id);
  if (before === null || before?.provider === next.provider) return known;
  if (before === undefined && known.size >= MAX_CONNECTORS) return known;
  return new Map(known).set(next.id, before ? null : next);
}

/** Watches for wallets until the returned function is called. `onChange` gets them all each time. */
export function watchConnectors(onChange: (connectors: Connector[]) => void): () => void {
  let known: ReadonlyMap<string, Connector | null> = new Map();
  const tell = () => {
    const found = [...known.values()].filter((connector) => connector !== null);
    const { ethereum } = window as { ethereum?: unknown };
    if (found.length === 0 && isProvider(ethereum)) {
      found.push({ id: "injected", name: "Browser wallet", provider: ethereum });
    }
    onChange(found);
  };
  const onAnnounce = (event: Event) => {
    const connector = announced((event as CustomEvent<unknown>).detail);
    if (!connector) return;
    known = withAnnounced(known, connector);
    tell();
  };
  window.addEventListener(ANNOUNCE, onAnnounce);
  window.dispatchEvent(new Event(REQUEST));
  tell();
  return () => window.removeEventListener(ANNOUNCE, onAnnounce);
}

/** Why a wallet did not answer as asked. */
export type Problem =
  | "rejected"
  | "unauthorized"
  | "pending"
  | "unsupported"
  | "offline"
  | "expired"
  | "odd";

export class WalletProblem extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
    this.name = "WalletProblem";
  }
}

/** EIP-1193's codes, and -32002, with which wallets say an earlier request still waits. */
const CODES = new Map<unknown, Problem>([
  [4001, "rejected"],
  [4100, "unauthorized"],
  [4200, "unsupported"],
  [4900, "offline"],
  [4901, "offline"],
  [-32002, "pending"],
  [-32003, "expired"],
  [-32601, "unsupported"],
]);

async function ask(provider: Provider, method: Method, params?: readonly string[]) {
  try {
    return await provider.request(params ? { method, params } : { method });
  } catch (error) {
    throw new WalletProblem(CODES.get(isRecord(error) ? error.code : undefined) ?? "odd");
  }
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const MAX_ACCOUNTS = 20;

/** The accounts the person lets this site see. A locked wallet answers with none. */
export async function requestAccounts(provider: Provider): Promise<string[]> {
  const answer = await ask(provider, "eth_requestAccounts");
  const accounts = Array.isArray(answer) ? answer : [];
  const valid = accounts.filter(
    (account): account is string => typeof account === "string" && ADDRESS.test(account),
  );
  if (valid.length === 0) throw new WalletProblem("unauthorized");
  const unique = new Map(valid.map((address) => [address.toLowerCase(), address]));
  return [...unique.values()].slice(0, MAX_ACCOUNTS);
}

export async function requestChain(provider: Provider): Promise<number> {
  const answer = await ask(provider, "eth_chainId");
  const chain = typeof answer === "string" && /^0x[0-9a-f]+$/i.test(answer) ? Number(answer) : 0;
  if (!Number.isSafeInteger(chain) || chain < 1) throw new WalletProblem("odd");
  return chain;
}

const hex = (text: string) =>
  `0x${Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;

/** Asks for a signature over `message`, which is plain text and can move nothing. */
export async function requestSignature(
  provider: Provider,
  message: string,
  address: string,
): Promise<string> {
  const answer = await ask(provider, "personal_sign", [hex(message), address]);
  if (typeof answer !== "string" || !/^0x[0-9a-f]+$/i.test(answer)) throw new WalletProblem("odd");
  return answer;
}

export const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** "0x1234…abcd". */
export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
