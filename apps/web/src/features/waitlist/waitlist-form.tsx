"use client";

import { type FormEvent, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import styles from "./waitlist.module.css";

const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());

/**
 * The waitlist is not open yet: the form validates the address but stores nothing.
 * The input has no name, so a submit before hydration never puts the address in the URL.
 */
export function WaitlistForm() {
  const [email, setEmail] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const error =
    attempted && !isEmail(email)
      ? email.trim()
        ? "Enter a full address, like name@example.com."
        : "Enter your email address."
      : "";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    setSubmitted(isEmail(email));
  }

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
            setSubmitted(false);
          }}
        />
        <Button type="submit" className={styles.submit}>
          Join the waitlist
        </Button>
      </div>
      <p className={styles.notice} role="status" aria-live="polite">
        {submitted ? "Thanks. Sign-ups open soon, so we haven't saved your email yet." : ""}
      </p>
    </form>
  );
}
