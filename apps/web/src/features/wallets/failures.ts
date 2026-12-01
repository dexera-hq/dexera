import type { ErrorCode } from "@dexera/api-client";
import { errorCode } from "@/lib/web-client";
import { type Problem, WalletProblem } from "./problems";

/** What went wrong while connecting, and what to do. `null` leaves the API's own words. */
export type Failure = { title: string; hint: string };

const PROBLEMS: Record<Problem, (wallet: string) => Failure> = {
  rejected: (wallet) => ({
    title: "Request cancelled",
    hint: `It was declined in ${wallet}. Nothing was connected.`,
  }),
  unauthorized: (wallet) => ({
    title: `${wallet} shared no account`,
    hint: "Unlock it, allow this site to see the account, and try again.",
  }),
  pending: (wallet) => ({
    title: `${wallet} is waiting for you`,
    hint: "Open it and answer or dismiss its earlier request, then try again.",
  }),
  unsupported: (wallet) => ({
    title: `${wallet} can't sign this message`,
    hint: "Choose another wallet.",
  }),
  offline: (wallet) => ({
    title: `${wallet} is offline`,
    hint: "Check that it is connected to a network and try again.",
  }),
  expired: (wallet) => ({
    title: "The request expired",
    hint: `${wallet} didn't answer in time. Try again.`,
  }),
  odd: (wallet) => ({
    title: `${wallet} didn't answer as expected`,
    hint: "Open it to see whether it needs something, then try again.",
  }),
};

/** What the API refuses, where more can be said than its message does. */
const REFUSALS: Partial<Record<ErrorCode, (wallet: string) => Failure>> = {
  wallet_mismatch: (wallet) => ({
    title: "Signed by another account",
    hint: `Select the account you chose in ${wallet}, then sign again.`,
  }),
  wallet_challenge_expired: () => ({
    title: "The message expired",
    hint: "It is good for five minutes and one signature. Sign a new one.",
  }),
  contract_wallet: () => ({
    title: "Smart contract wallets aren't supported yet",
    hint: "Connect an account with its own key instead.",
  }),
  wallet_limit_reached: () => ({
    title: "You have the most wallets allowed",
    hint: "Disconnect one in Settings to connect another.",
  }),
  invalid_signature: (wallet) => ({
    title: "The signature couldn't be read",
    hint: `Sign again in ${wallet}, or choose another wallet.`,
  }),
};

/** A failure Dexera can say more about than the API's message; null for any other. */
export function failureOf(error: unknown, wallet: string): Failure | null {
  if (error instanceof WalletProblem) return PROBLEMS[error.problem](wallet);
  const code = errorCode(error);
  return (code && REFUSALS[code]?.(wallet)) ?? null;
}
