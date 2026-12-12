"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import styles from "./session-unavailable.module.css";

/**
 * Shown when the API cannot confirm the session. The session may well be valid, so the person
 * stays signed in and can try again instead of being sent to sign in.
 */
export function SessionUnavailable() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <main className={styles.page}>
      <Alert tone="danger" title="Dexera is unavailable right now" className={styles.alert}>
        <span className={styles.note}>You are still signed in. Try again in a moment.</span>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={pending}
          onClick={() => startTransition(() => router.refresh())}
        >
          Try again
        </Button>
      </Alert>
    </main>
  );
}
