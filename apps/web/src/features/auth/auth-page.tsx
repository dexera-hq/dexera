"use client";

import type { Route } from "next";
import Image from "next/image";
import { useState } from "react";
import { Wordmark } from "@/components/wordmark/wordmark";
import { type AuthMode, loginHref } from "@/lib/login";
import { ROUTES } from "@/lib/routes";
import { AuthFlow } from "./auth-flow";
import styles from "./auth-page.module.css";

/**
 * The sign-in and sign-up pages: the photograph beside the form on wide screens, above it on
 * phones. Switching between the two keeps the page and what was typed, and updates the address
 * so a reload opens the same one.
 */
export function AuthPage({ mode, next }: { mode: AuthMode; next: Route | null }) {
  const [photo, setPhoto] = useState(true);
  return (
    <div className={styles.page}>
      <div className={styles.visual}>
        <div className={styles.visualMark}>
          <Wordmark href={ROUTES.home} />
        </div>
        {photo && (
          // Its own positioned frame: the panel turns sticky on wide screens, which `fill` refuses.
          <div className={styles.photoFrame}>
            <Image
              src="/media/auth-mountains.webp"
              alt=""
              fill
              sizes="(min-width: 960px) 50vw, 100vw"
              preload
              unoptimized
              className={styles.photo}
              onError={() => setPhoto(false)}
            />
          </div>
        )}
      </div>
      <main className={styles.panel}>
        <header className={styles.bar}>
          <Wordmark href={ROUTES.home} />
        </header>
        <div className={styles.column}>
          <AuthFlow
            initialMode={mode}
            next={next}
            onModeChange={(to) =>
              window.history.replaceState(null, "", loginHref(next ?? undefined, { mode: to }))
            }
          />
        </div>
      </main>
    </div>
  );
}
