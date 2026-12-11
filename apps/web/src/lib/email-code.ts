import type { EmailCodeAccepted } from "@dexera/api-client";

/**
 * An emailed code, as sign in, sign up, a reset and the password settings all use it: its
 * length, the check before it is sent, and what the browser keeps once one is on its way.
 */

/** Digits in an emailed code, as the API sends them. */
export const CODE_LENGTH = 6;

const WHOLE_CODE = new RegExp(`^\\d{${CODE_LENGTH}}$`);

/** True once a code has all its digits. */
export const isWholeCode = (code: string) => WHOLE_CODE.test(code);

/** A message for a code that cannot be sent yet, or undefined once it is whole. */
export function codeProblem(code: string): string | undefined {
  return isWholeCode(code) ? undefined : `Enter all ${CODE_LENGTH} digits.`;
}

/** A code on its way: when another may be asked for (epoch ms), how long that wait is, and how
 * long the code lasts. */
export type SentCode = { resendAt: number; resendWaitSeconds: number; expiresInSeconds: number };

/** What the browser keeps of the API's answer to a code request. */
export function sentCode(accepted: EmailCodeAccepted): SentCode {
  return {
    resendAt: Date.now() + accepted.resend_after_seconds * 1000,
    resendWaitSeconds: accepted.resend_after_seconds,
    expiresInSeconds: accepted.expires_in_seconds,
  };
}

/** The same code, its resend held until a limit ends at `until` (epoch ms). */
export function heldUntil<T extends SentCode>(sent: T, until: number): T {
  return {
    ...sent,
    resendAt: until,
    resendWaitSeconds: Math.max(1, Math.ceil((until - Date.now()) / 1000)),
  };
}
