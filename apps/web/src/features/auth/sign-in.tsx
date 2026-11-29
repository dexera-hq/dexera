"use client";

import { PASSWORDS_ENABLED } from "@dexera/api-client";
import type { Route } from "next";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
 * Arc's method chooser opens both modes. Email codes use the existing API, and passwords do
 * too while the API accepts them (`PASSWORDS_ENABLED`);
 * passkey sign-up is an isolated UI preview, while passkey sign-in and SSO are unavailable. With `next`
 * (a dashboard path), successful authentication goes there.
 */
export function SignIn({ account, next }: { account: string | null; next: Route | null }) {
  const router = useRouter();
  const [backgroundAvailable, setBackgroundAvailable] = useState(true);
  const continueTo = (result: LoginVerifyResult) => {
    if (result.ok && next) router.replace(next);
    return result;
  };
  return (
    <LoginCentered
      fullScreen
      className={styles.page}
      background={
        <div className={styles.background}>
          {backgroundAvailable && (
            <Image
              src="/media/auth-mountains.webp"
              alt=""
              fill
              sizes="100vw"
              preload
              unoptimized
              className={styles.photograph}
              onError={() => setBackgroundAvailable(false)}
            />
          )}
        </div>
      }
      productName={SITE.name}
      brand={<Wordmark href={ROUTES.home} />}
      passkey
      passkeySignupPreview
      providers={["Google", "Apple", "GitHub"]}
      {...(account ? { initialAccount: account } : {})}
      onRequestCode={requestCode}
      onVerifyCode={async (email, code) => continueTo(await verifyCode(email, code))}
      {...(PASSWORDS_ENABLED
        ? {
            onPasswordSignIn: async (login: string, password: string) =>
              continueTo(await signInWithPassword(login, password)),
          }
        : {})}
      passwordSignUp={PASSWORDS_ENABLED}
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
