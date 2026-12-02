import {
  isWallet,
  isWalletChallenge,
  isWalletHoldingsSnapshot,
  isWalletList,
  isWalletSync,
  type Wallet,
  type WalletHoldingsSnapshot,
  type WalletId,
  type WalletList,
  type WalletSync,
} from "@dexera/api-client";
import { WEB_API } from "@/lib/web-api";
import { webEmpty, webJson } from "@/lib/web-client";
import { type Provider, requestChain, requestSignature } from "./provider";

export function fetchWallets(signal: AbortSignal): Promise<WalletList> {
  return webJson(WEB_API.wallets, isWalletList, { signal });
}

export function fetchWalletPositions(signal: AbortSignal): Promise<WalletHoldingsSnapshot> {
  return webJson(WEB_API.walletPositions, isWalletHoldingsSnapshot, { signal });
}

/**
 * Proves `address` with a signature and links it. `stillWanted` is asked after the wallet answers:
 * a signature given once the person left is dropped.
 */
export async function proveWallet(
  provider: Provider,
  address: string,
  name: string,
  stillWanted: () => boolean,
  onSigned: () => void,
): Promise<Wallet | null> {
  const chain = await requestChain(provider);
  if (!stillWanted()) return null;
  const challenge = await webJson(WEB_API.walletChallenges, isWalletChallenge, {
    method: "POST",
    json: { address, chain_id: chain },
    expect: 201,
  });
  if (!stillWanted()) return null;
  const signature = await requestSignature(provider, challenge.message, address);
  if (!stillWanted()) return null;
  onSigned();
  return webJson(WEB_API.wallets, isWallet, {
    method: "POST",
    json: { challenge: challenge.id, signature, name },
    expect: 201,
  });
}

export function saveName(wallet: WalletId, name: string): Promise<void> {
  return webEmpty(WEB_API.wallet(wallet), { method: "PATCH", json: { name } });
}

export function disconnect(wallet: WalletId): Promise<void> {
  return webEmpty(WEB_API.wallet(wallet), { method: "DELETE" });
}

/** One step. The venue may take its time, so the wait is longer than for other routes. */
export function syncStep(wallet: WalletId, signal: AbortSignal): Promise<WalletSync> {
  return webJson(WEB_API.walletSync(wallet), isWalletSync, {
    method: "POST",
    signal,
    patient: true,
    timeoutMs: 30_000,
  });
}
