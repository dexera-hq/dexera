"use client";

import { type Account, isAccount } from "@dexera/api-client";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { passwordProblem, usernameProblem } from "@/lib/credentials";
import { loginHref } from "@/lib/login";
import { ROUTES } from "@/lib/routes";
import { isSignedIn, WEB_API } from "@/lib/web-api";
import { failureMessage, isSignedOut, webJson } from "@/lib/web-client";
import styles from "./settings.module.css";

export function CredentialsSettings({
  account,
  passwordUpdated,
}: {
  account: Account;
  passwordUpdated: boolean;
}) {
  const router = useRouter();
  const [username, setUsername] = useState(account.username ?? "");
  const [savedUsername, setSavedUsername] = useState(account.username ?? "");
  const [nameBusy, setNameBusy] = useState(false);
  const namePending = useRef(false);
  const [nameError, setNameError] = useState("");
  const [nameNotice, setNameNotice] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const passwordPending = useRef(false);
  const [passwordError, setPasswordError] = useState("");
  const [attempted, setAttempted] = useState(false);

  function failed(error: unknown): string {
    if (isSignedOut(error)) router.replace(loginHref(ROUTES.settings));
    return failureMessage(error);
  }

  async function saveName(event: FormEvent) {
    event.preventDefault();
    if (namePending.current) return;
    setNameNotice("");
    const problem = usernameProblem(username);
    setNameError(problem ?? "");
    if (problem) return;
    namePending.current = true;
    setNameBusy(true);
    try {
      const result = await webJson(WEB_API.accountUsername, isAccount, {
        method: "PUT",
        json: { username: username.trim() },
      });
      setUsername(result.username ?? "");
      setSavedUsername(result.username ?? "");
      setNameNotice("Username saved. Use your new username or your email to sign in.");
      router.refresh();
    } catch (error) {
      setNameError(failed(error));
    } finally {
      namePending.current = false;
      setNameBusy(false);
    }
  }

  const newProblem = passwordProblem(next);
  const confirmProblem = confirmation !== next ? "The passwords do not match." : undefined;
  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (passwordPending.current) return;
    setAttempted(true);
    setPasswordError("");
    if (!current || newProblem || confirmProblem) return;
    if (current === next) {
      setPasswordError("Choose a different new password.");
      return;
    }
    passwordPending.current = true;
    setPasswordBusy(true);
    try {
      await webJson(WEB_API.accountPassword, isSignedIn, {
        method: "PUT",
        json: { current_password: current, new_password: next },
      });
      setCurrent("");
      setNext("");
      setConfirmation("");
      // A full navigation closes streams authenticated with the revoked token. The query
      // only displays confirmation; authorization always comes from the fresh cookie.
      window.location.replace(`${ROUTES.settings}?password=updated`);
    } catch (error) {
      setPasswordError(failed(error));
      passwordPending.current = false;
      setPasswordBusy(false);
    }
  }

  return (
    <>
      <section className={styles.section} aria-labelledby="username-title">
        <h2 id="username-title">Username</h2>
        <form className={styles.form} onSubmit={saveName} noValidate>
          <Input
            label="Username"
            value={username}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            disabled={nameBusy || passwordBusy}
            description="Your public name in chat. You can also use it to sign in."
            error={nameError}
            onChange={(event) => {
              setUsername(event.target.value);
              setNameError("");
              setNameNotice("");
            }}
          />
          <div className={styles.actions}>
            <Button
              type="submit"
              variant="secondary"
              loading={nameBusy}
              disabled={nameBusy || passwordBusy || username.trim() === savedUsername}
            >
              Save username
            </Button>
          </div>
          <p role="status" aria-live="polite">
            {nameNotice}
          </p>
        </form>
      </section>
      <section className={styles.section} aria-labelledby="password-title">
        <h2 id="password-title">Password</h2>
        <p>Changing your password signs out your other sessions.</p>
        <form className={styles.form} onSubmit={savePassword} noValidate>
          <Input
            label="Current password"
            type="password"
            autoComplete="current-password"
            value={current}
            disabled={passwordBusy || nameBusy}
            error={attempted && !current ? "Enter your current password." : ""}
            onChange={(event) => {
              setCurrent(event.target.value);
              setPasswordError("");
            }}
          />
          <Input
            label="New password"
            type="password"
            autoComplete="new-password"
            value={next}
            disabled={passwordBusy || nameBusy}
            error={attempted ? (newProblem ?? "") : ""}
            onChange={(event) => {
              setNext(event.target.value);
              setPasswordError("");
            }}
          />
          <Input
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            value={confirmation}
            disabled={passwordBusy || nameBusy}
            error={attempted ? (confirmProblem ?? "") : ""}
            onChange={(event) => setConfirmation(event.target.value)}
          />
          {passwordError && (
            <p role="alert" className={styles.error}>
              {passwordError}
            </p>
          )}
          <div className={styles.actions}>
            <Button
              type="submit"
              variant="secondary"
              loading={passwordBusy}
              disabled={passwordBusy || nameBusy}
            >
              Change password
            </Button>
          </div>
          <p role="status" aria-live="polite">
            {passwordUpdated && !passwordError
              ? "Password changed. Your other sessions have been signed out."
              : ""}
          </p>
        </form>
      </section>
    </>
  );
}
