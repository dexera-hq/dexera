"use client";

import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  LoginCentered,
  type LoginVerifyResult,
} from "@/components/arc/blocks/login-centered/login-centered";
import { Wordmark } from "@/components/wordmark/wordmark";
import { ROUTES } from "@/lib/routes";
import { SITE } from "@/lib/site";
import { register, requestCode, signInWithPassword, signOut, verifyCode } from "./api";
import styles from "./sign-in.module.css";

/**
 * Sign in with a username or email and a password, or with an emailed code; sign up with an
 * email, a username and a password, confirmed by a code. With `next` (a dashboard path), a
 * successful sign in goes there. Passkeys and single sign-on stay hidden until implemented.
 */
export function SignIn({ account, next }: { account: string | null; next: Route | null }) {
  const router = useRouter();
  const continueTo = (result: LoginVerifyResult) => {
    if (result.ok && next) router.replace(next);
    return result;
  };
  return (
    <LoginCentered
      fullScreen
      productName={SITE.name}
      brand={<Wordmark href={ROUTES.home} />}
      passkey={false}
      providers={[]}
      {...(account ? { initialAccount: account } : {})}
      onRequestCode={requestCode}
      onVerifyCode={async (email, code) => continueTo(await verifyCode(email, code))}
      onPasswordSignIn={async (login, password) =>
        continueTo(await signInWithPassword(login, password))
      }
      onRegister={async (details, code) => continueTo(await register(details, code))}
      onSignOut={signOut}
      continueAction={
        <Link href={ROUTES.dashboard} className={styles.continue}>
          Open the dashboard
        </Link>
      }
    />
  );
}
