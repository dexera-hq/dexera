import type {
  LoginCodeResult,
  LoginVerifyResult,
} from "@/components/arc/blocks/login-centered/login-centered";
import { isCodeSent, isSignedIn, WEB_API } from "@/lib/web-api";
import { failureMessage, webJson } from "@/lib/web-client";

/** The route's user-safe message, or a generic one for anything unexpected. */
const failure = (error: unknown) => ({ ok: false, message: failureMessage(error) }) as const;

export async function requestCode(email: string): Promise<LoginCodeResult> {
  try {
    const sent = await webJson(WEB_API.authCode, isCodeSent, {
      method: "POST",
      json: { email },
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
    const signedIn = await webJson(WEB_API.authSession, isSignedIn, {
      method: "POST",
      json: { email, code },
    });
    return { ok: true, email: signedIn.session.account.email, created: signedIn.account_created };
  } catch (error) {
    return failure(error);
  }
}

export { signOut } from "@/lib/sign-out";
