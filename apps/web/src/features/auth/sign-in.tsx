"use client";

import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoginCentered } from "@/components/arc/blocks/login-centered/login-centered";
import { Wordmark } from "@/components/wordmark/wordmark";
import { ROUTES } from "@/lib/routes";
import { SITE } from "@/lib/site";
import { requestCode, signOut, verifyCode } from "./api";
import styles from "./sign-in.module.css";

/**
 * Email code sign in and sign up. With `next` (a dashboard path), a successful sign in goes
 * there. Passkeys and single sign-on stay hidden until implemented.
 */
export function SignIn({ account, next }: { account: string | null; next: Route | null }) {
  const router = useRouter();
  return (
    <LoginCentered
      fullScreen
      productName={SITE.name}
      brand={<Wordmark href={ROUTES.home} />}
      passkey={false}
      providers={[]}
      {...(account ? { initialAccount: account } : {})}
      onRequestCode={requestCode}
      onVerifyCode={async (email, code) => {
        const result = await verifyCode(email, code);
        if (result.ok && next) router.replace(next);
        return result;
      }}
      onSignOut={signOut}
      continueAction={
        <Link href={ROUTES.dashboard} className={styles.continue}>
          Open the dashboard
        </Link>
      }
    />
  );
}
