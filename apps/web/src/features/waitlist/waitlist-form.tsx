"use client";

import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type FormEvent, type ReactNode, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { CooldownText } from "@/components/cooldown/cooldown";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { emailProblem } from "@/lib/email";
import { WEB_API } from "@/lib/web-api";
import { failureMessage, webEmpty } from "@/lib/web-client";
import styles from "./waitlist.module.css";

const JOINED = "You're on the list. We'll email you when Dexera opens.";

/**
 * Joins the waitlist. An address that is already listed gets the same answer as a new one.
 * The input has no name, so a submit before hydration never puts the address in the URL.
 */
export function WaitlistForm() {
  const [email, setEmail] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const { cooldown, ended, holdFor } = useCooldown();
  const error = attempted ? (emailProblem(email) ?? "") : "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    if (pending || cooldown || emailProblem(email) !== undefined) return;
    setPending(true);
    setNotice("");
    try {
      await webEmpty(WEB_API.waitlist, { method: "POST", json: { email } });
      setNotice(JOINED);
    } catch (failure) {
      // What was typed stays in the field, so trying again needs no retyping.
      if (!holdFor(failure)) setNotice(failureMessage(failure));
    } finally {
      setPending(false);
    }
  }

  const joined = notice === JOINED && !cooldown;
  let status: ReactNode = notice;
  if (cooldown) status = <CooldownText cooldown={cooldown} />;
  else if (ended && !notice) status = "You can try again now.";

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <div className={styles.fields}>
        <Input
          label="Email"
          hideLabel
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="name@example.com"
          value={email}
          error={error}
          onChange={(event) => {
            setEmail(event.target.value);
            setNotice("");
          }}
        />
        <Button type="submit" className={styles.submit} loading={pending}>
          Join the waitlist
        </Button>
      </div>
      <p
        className={joined ? `${styles.notice} ${styles.joined}` : styles.notice}
        role="status"
        aria-live="polite"
      >
        {joined && (
          <HugeiconsIcon
            icon={CheckmarkCircle02Icon}
            size={18}
            aria-hidden
            className={styles.tick}
          />
        )}
        {status}
      </p>
      <p className={styles.consent}>We keep your email only to tell you when Dexera opens.</p>
    </form>
  );
}
