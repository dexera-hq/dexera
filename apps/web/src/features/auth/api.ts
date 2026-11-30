import type { ErrorCode } from "@dexera/api-client";
import type {
  LoginCodeResult,
  LoginFailure,
  LoginField,
  LoginRegistration,
  LoginVerifyResult,
} from "@/components/arc/blocks/login-centered/login-centered";
import { displayName } from "@/lib/account";
import { isCodeSent, isSignedIn, type SignedIn, WEB_API } from "@/lib/web-api";
import { errorCode, failureMessage, isRateLimited, retryAfter, webJson } from "@/lib/web-client";

/** The sign-up field each error code concerns; others show on the current step. */
const FIELDS: Partial<Record<ErrorCode, LoginField>> = {
  invalid_email: "email",
  invalid_username: "username",
  username_taken: "username",
  invalid_password: "password",
};

/** The route's user-safe message, or a generic one for anything unexpected. */
function failure(error: unknown): LoginFailure {
  const code = errorCode(error);
  const field = code && FIELDS[code];
  const wait = isRateLimited(error) ? Math.ceil(retryAfter(error) / 1000) : 0;
  return {
    ok: false,
    message: failureMessage(error),
    ...(field ? { field } : {}),
    ...(wait ? { retryAfterSeconds: wait } : {}),
  };
}

const signedIn = ({ session, account_created }: SignedIn): LoginVerifyResult => ({
  ok: true,
  account: displayName(session.account),
  created: account_created,
});

/** Sends a code to sign in, or with `username` to confirm a sign up (the name is checked first). */
export async function requestCode(
  email: string,
  _mode: unknown,
  username?: string,
): Promise<LoginCodeResult> {
  try {
    const sent = await webJson(WEB_API.authCode, isCodeSent, {
      method: "POST",
      json: username === undefined ? { email } : { email, username },
      expect: 202,
    });
    return {
      ok: true,
      resendAfterSeconds: sent.resend_after_seconds,
      expiresInSeconds: sent.expires_in_seconds,
    };
  } catch (error) {
    return failure(error);
  }
}

export async function verifyCode(email: string, code: string): Promise<LoginVerifyResult> {
  try {
    return signedIn(
      await webJson(WEB_API.authSession, isSignedIn, { method: "POST", json: { email, code } }),
    );
  } catch (error) {
    return failure(error);
  }
}

/**
 * Signs up. An address that already has an account signs in to it instead: a refused sign up
 * leaves the code unspent, and the code proves the address either way.
 */
export async function register(
  details: LoginRegistration,
  code: string,
): Promise<LoginVerifyResult> {
  try {
    return signedIn(
      await webJson(WEB_API.authRegistration, isSignedIn, {
        method: "POST",
        json: { ...details, code },
      }),
    );
  } catch (error) {
    if (errorCode(error) === "account_exists") return verifyCode(details.email, code);
    return failure(error);
  }
}

export async function signInWithPassword(
  login: string,
  password: string,
): Promise<LoginVerifyResult> {
  try {
    return signedIn(
      await webJson(WEB_API.authPassword, isSignedIn, {
        method: "POST",
        json: { login, password },
      }),
    );
  } catch (error) {
    return failure(error);
  }
}

export { signOut } from "@/lib/sign-out";
