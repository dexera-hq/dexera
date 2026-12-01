import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { expect, type Page } from "@playwright/test";

/** A key made for one test, never anyone's. */
export function generatedKey() {
  const secret = secp256k1.utils.randomSecretKey();
  const point = secp256k1.getPublicKey(secret, false).slice(1);
  return { secret, address: `0x${bytesToHex(keccak_256(point).slice(-20))}` };
}

export type Key = ReturnType<typeof generatedKey>;

/** What `personal_sign` answers for `text` (EIP-191). */
export function personalSign(key: Key, text: Uint8Array): string {
  const prefix = utf8ToBytes(`\u0019Ethereum Signed Message:\n${text.length}`);
  const signature = secp256k1.sign(keccak_256(concatBytes(prefix, text)), key.secret, {
    prehash: false,
    format: "recovered",
  });
  // Recovery first in this library, last and from 27 in a wallet.
  const [recovery = 0] = signature;
  return `0x${bytesToHex(signature.slice(1))}${(27 + recovery).toString(16)}`;
}

/** What the pretend wallet does, changed as a test goes. */
export type WalletScript = {
  keys: Key[];
  /** Signs with this key whatever it is asked. */
  signer?: Key;
  /** Answers a method with an error of this code. */
  errors: Record<string, number>;
  /** Methods it was asked for, in order. */
  asked: string[];
  /** The last text it was asked to sign. */
  message: string;
  /** Holds signatures back until it settles. */
  hold?: Promise<void>;
};

/** Puts a wallet in every page opened from now on, announced as EIP-6963 says. */
export async function installWallet(
  page: Page,
  keys: Key[] = [generatedKey()],
): Promise<WalletScript> {
  const script: WalletScript = { keys, errors: {}, asked: [], message: "" };
  await page.exposeFunction("__wallet", async (method: string, params: string[] = []) => {
    script.asked.push(method);
    const code = script.errors[method];
    if (code) return { code };
    if (method === "eth_requestAccounts") return { result: script.keys.map((key) => key.address) };
    if (method === "eth_chainId") return { result: "0xa4b1" };
    if (method !== "personal_sign") return { code: 4200 };
    const [text = "", address] = params;
    const bytes = Buffer.from(text.slice(2), "hex");
    script.message = bytes.toString("utf8");
    await script.hold;
    const key = script.signer ?? script.keys.find((item) => item.address === address);
    return key ? { result: personalSign(key, bytes) } : { code: 4100 };
  });
  await page.addInitScript(() => {
    const ask = (window as unknown as Record<string, unknown>).__wallet as (
      method: string,
      params?: string[],
    ) => Promise<{ code?: number; result?: unknown }>;
    const provider = {
      request: async ({ method, params }: { method: string; params?: string[] }) => {
        const { code, result } = await ask(method, params);
        if (code) throw Object.assign(new Error("refused"), { code });
        return result;
      },
    };
    const detail = Object.freeze({
      info: Object.freeze({
        uuid: "350670db-19fa-4704-a166-e52e178b59d2",
        name: "Test Wallet",
        icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>",
        rdns: "example.wallet",
      }),
      provider,
    });
    const announce = () =>
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
  });
  return script;
}

/** Connects the pretend wallet from the portfolio. */
export async function connect(page: Page) {
  await page.locator("main").getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Test Wallet" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sign message" }).click();
  await expect(page.getByRole("dialog").getByText("History read", { exact: true })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
