"use client";

import { type Account, isAccount } from "@dexera/api-client";
import { Wallet01Icon } from "@hugeicons/core-free-icons";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Input } from "@/components/arc/input/input";
import { PasswordField } from "@/components/arc/password-field/password-field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { Icon } from "@/components/icon/icon";
import { passwordProblem, usernameProblem } from "@/lib/credentials";
import { loginHref } from "@/lib/login";
import { ROUTES } from "@/lib/routes";
import { isSignedIn, WEB_API } from "@/lib/web-api";
import { failureMessage, isSignedOut, webJson } from "@/lib/web-client";
import { ProfilePrivacy } from "./profile-privacy";
import styles from "./settings.module.css";

export function CredentialsSettings({
  account,
  passwordUpdated,
  children,
  notifications,
}: {
  account: Account;
  passwordUpdated: boolean;
  children: ReactNode;
  notifications: ReactNode;
}) {
  const router = useRouter();
  const [tab, setTab] = useState(passwordUpdated ? "security" : "profile");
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
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList aria-label="Account settings">
        <TabsTrigger value="profile">Profile</TabsTrigger>
        <TabsTrigger value="wallets">Wallets</TabsTrigger>
        <TabsTrigger value="security">Security</TabsTrigger>
        <TabsTrigger value="notifications">Notifications</TabsTrigger>
      </TabsList>
      <TabsContent value="profile" forceMount hidden={tab !== "profile"}>
        <div className={styles.profileLayout}>
          <section className={styles.section} aria-labelledby="profile-title">
            <div className={styles.sectionHeading}>
              <h2 id="profile-title">Profile information</h2>
            </div>
            <div className={styles.profileGrid}>
              {children}
              <section className={styles.details} aria-labelledby="username-title">
                <div className={styles.sectionHeading}>
                  <h3 id="username-title" className={styles.visuallyHidden}>
                    Username
                  </h3>
                </div>
                <form className={styles.group} onSubmit={saveName} noValidate>
                  <Input label="Email address" type="email" value={account.email} readOnly />
                  <Input
                    label="Username"
                    value={username}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={nameBusy || passwordBusy}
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
            </div>
          </section>
          <ProfilePrivacy username={savedUsername} />
        </div>
      </TabsContent>
      <TabsContent value="wallets" forceMount hidden={tab !== "wallets"}>
        <section className={styles.section} aria-labelledby="wallets-title">
          <div className={styles.sectionHeading}>
            <h2 id="wallets-title">Wallets</h2>
          </div>
          <EmptyState
            icon={<Icon icon={Wallet01Icon} size={24} />}
            title="Wallet connections are not available yet"
            description="Wallet support is coming later."
          />
        </section>
      </TabsContent>
      <TabsContent value="security" forceMount hidden={tab !== "security"}>
        <section className={`${styles.section} ${styles.security}`} aria-label="Password">
          <div className={styles.sectionHeading}>
            <h2 id="password-title">Account security</h2>
            <p>Changing your password signs out your other sessions.</p>
          </div>
          <form className={styles.group} onSubmit={savePassword} noValidate>
            <PasswordField
              label="Current password"
              autoComplete="current-password"
              value={current}
              disabled={passwordBusy || nameBusy}
              error={attempted && !current ? "Enter your current password." : ""}
              onChange={(event) => {
                setCurrent(event.target.value);
                setPasswordError("");
              }}
            />
            <div className={styles.passwordPair}>
              <PasswordField
                label="New password"
                autoComplete="new-password"
                value={next}
                disabled={passwordBusy || nameBusy}
                error={attempted ? (newProblem ?? "") : ""}
                onChange={(event) => {
                  setNext(event.target.value);
                  setPasswordError("");
                }}
              />
              <PasswordField
                label="Confirm new password"
                autoComplete="new-password"
                value={confirmation}
                disabled={passwordBusy || nameBusy}
                error={attempted ? (confirmProblem ?? "") : ""}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </div>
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
      </TabsContent>
      <TabsContent value="notifications" forceMount hidden={tab !== "notifications"}>
        {notifications}
      </TabsContent>
    </Tabs>
  );
}
