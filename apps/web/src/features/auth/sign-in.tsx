"use client";

import Link from "next/link";
import {
  LoginCentered,
  type LoginCodeResult,
  type LoginVerifyResult,
} from "@/components/arc/blocks/login-centered/login-centered";
import styles from "./sign-in.module.css";

type ErrorBody = { error?: { message?: unknown } };

const UNAVAILABLE = "We couldn't reach Dexera. Check your connection and try again.";

async function post(path: string, body: unknown): Promise<{ status: number; json: unknown }> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

/** Prefers the server's user-safe message; falls back to a generic one. */
function message(json: unknown): string {
  const text = (json as ErrorBody | null)?.error?.message;
  return typeof text === "string" && text.length > 0 && text.length < 200 ? text : UNAVAILABLE;
}

async function requestCode(email: string): Promise<LoginCodeResult> {
  try {
    const { status, json } = await post("/api/auth/code", { email });
    if (status !== 202) return { ok: false, message: message(json) };
    const resend = (json as { resend_after_seconds?: unknown }).resend_after_seconds;
    return typeof resend === "number" ? { ok: true, resendAfterSeconds: resend } : { ok: true };
  } catch {
    return { ok: false, message: UNAVAILABLE };
  }
}

async function verifyCode(email: string, code: string): Promise<LoginVerifyResult> {
  try {
    const { status, json } = await post("/api/auth/session", { email, code });
    const body = json as { account?: { email?: unknown }; account_created?: unknown } | null;
    if (status !== 200 || typeof body?.account?.email !== "string") {
      return { ok: false, message: message(json) };
    }
    return { ok: true, email: body.account.email, created: body.account_created === true };
  } catch {
    return { ok: false, message: UNAVAILABLE };
  }
}

async function signOut(): Promise<boolean> {
  try {
    const response = await fetch("/api/auth/session", {
      method: "DELETE",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    // Finish the exchange so a navigation right after sign out cannot abort it.
    await response.arrayBuffer();
    return response.status === 204;
  } catch {
    return false;
  }
}

/** Email code sign in and sign up. Passkeys and single sign-on stay hidden until implemented. */
export function SignIn({ account }: { account: string | null }) {
  return (
    <LoginCentered
      fullScreen
      productName="Dexera"
      brand={
        <Link href="/" className={styles.brand}>
          Dexera
        </Link>
      }
      passkey={false}
      providers={[]}
      {...(account ? { initialAccount: account } : {})}
      onRequestCode={requestCode}
      onVerifyCode={verifyCode}
      onSignOut={signOut}
    />
  );
}
