"use client";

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
 * Arc's method chooser opens both modes. Email and password states use the existing API;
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
