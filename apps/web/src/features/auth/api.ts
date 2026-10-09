import type {
  LoginCodeResult,
  LoginVerifyResult,
} from "@/components/arc/blocks/login-centered/login-centered";
import { errorMessage, isCodeSent, isSignedIn, WEB_API } from "@/lib/web-api";

const UNAVAILABLE = "We couldn't reach Dexera. Check your connection and try again.";
const TIMEOUT_MS = 15_000;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function call(path: string, method: "POST" | "DELETE", body?: unknown) {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  // Reading the body finishes the exchange, so a navigation right after cannot abort it.
  return { status: response.status, json: parseJson(await response.text()) };
}

/** The server's user-safe message, or a generic one for anything unexpected. */
const failure = (json: unknown) =>
  ({ ok: false, message: errorMessage(json) ?? UNAVAILABLE }) as const;

export async function requestCode(email: string): Promise<LoginCodeResult> {
  try {
    const { status, json } = await call(WEB_API.authCode, "POST", { email });
    if (status !== 202 || !isCodeSent(json)) return failure(json);
    return {
      ok: true,
      resendAfterSeconds: json.resend_after_seconds,
      expiresInSeconds: json.expires_in_seconds,
    };
  } catch {
    return failure(null);
  }
}

export async function verifyCode(email: string, code: string): Promise<LoginVerifyResult> {
  try {
    const { status, json } = await call(WEB_API.authSession, "POST", { email, code });
    if (status !== 200 || !isSignedIn(json)) return failure(json);
    return { ok: true, email: json.session.account.email, created: json.account_created };
  } catch {
    return failure(null);
  }
}

export async function signOut(): Promise<boolean> {
  try {
    return (await call(WEB_API.authSession, "DELETE")).status === 204;
  } catch {
    return false;
  }
}
