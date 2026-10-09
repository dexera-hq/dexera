"use client";

import { LoginCentered } from "@/components/arc/blocks/login-centered/login-centered";
import { Wordmark } from "@/components/wordmark/wordmark";
import { SITE } from "@/lib/site";
import { requestCode, signOut, verifyCode } from "./api";

/** Email code sign in and sign up. Passkeys and single sign-on stay hidden until implemented. */
export function SignIn({ account }: { account: string | null }) {
  return (
    <LoginCentered
      fullScreen
      productName={SITE.name}
      brand={<Wordmark href="/" />}
      passkey={false}
      providers={[]}
      {...(account ? { initialAccount: account } : {})}
      onRequestCode={requestCode}
      onVerifyCode={verifyCode}
      onSignOut={signOut}
    />
  );
}
