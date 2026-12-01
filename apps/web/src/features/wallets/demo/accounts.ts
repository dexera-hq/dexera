import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";

export type DemoAccount = { name: string; address: string; secret: Uint8Array };

/**
 * The demo wallet's accounts. Their keys are made from public words, so anyone can have them and
 * they protect nothing. The local API reads these addresses from its simulated Hyperliquid
 * (apps/api/src/mock/venue.rs).
 */
export const ACCOUNTS: readonly DemoAccount[] = [
  "Deposits and withdrawals",
  "Larger account",
  "No history",
  "Can't be read",
].map((name, index) => {
  const secret = keccak_256(utf8ToBytes(`Dexera development wallet ${index + 1}`));
  const point = secp256k1.getPublicKey(secret, false).slice(1);
  return { name, secret, address: `0x${bytesToHex(keccak_256(point).slice(-20))}` };
});

/** What `personal_sign` answers for `text` (EIP-191). */
export function sign(account: DemoAccount, text: Uint8Array): string {
  const prefix = utf8ToBytes(`\u0019Ethereum Signed Message:\n${text.length}`);
  const signature = secp256k1.sign(keccak_256(concatBytes(prefix, text)), account.secret, {
    prehash: false,
    format: "recovered",
  });
  // Recovery first in this library, last and from 27 in a wallet.
  return `0x${bytesToHex(signature.slice(1))}${(27 + signature[0]!).toString(16)}`;
}
