"use client";

import { Cancel01Icon, PencilEdit02Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState, useTransition } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { PasswordField } from "@/components/arc/password-field/password-field";
import { CodeEntry, isWholeCode } from "@/components/code-entry/code-entry";
import { NewPassword } from "@/components/new-password/new-password";
import {
  IconAction,
  SettingsBlock,
  SettingsFold,
  SettingsGroup,
  SettingsRow,
} from "@/components/settings-list/settings-list";
import { showToast } from "@/components/toast/toast";
import { passwordProblem } from "@/lib/credentials";
import { leaveIfSignedOut } from "@/lib/login";
import { errorCode, failureMessage } from "@/lib/web-client";
import { type PasswordProof, requestPasswordCode, savePassword } from "./api";
import styles from "./password-settings.module.css";

type Proof = PasswordProof["method"];
type Field = "current" | "code" | "next" | "form";
type Problem = { field: Exclude<Field, "form">; text: string } | null;

/** Where each refusal belongs, so what is wrong stays on its field. */
const FIELD_OF: Partial<Record<string, Field>> = {
  wrong_current_password: "current",
  invalid_code: "code",
  too_many_attempts: "code",
  invalid_password: "next",
  password_unchanged: "next",
};

/**
 * The account's password: whether there is one, and a form in place to set a first one or change
 * it. `isSet` is null when the API could not say. A first password always takes an emailed code;
 * a change takes the current password, or in its place a code for someone who forgot it
 * (ADR 0024).
 */
export function PasswordSettings({
  email,
  login,
  isSet,
}: {
  email: string;
  /** What a password manager should file the password under. */
  login: string;
  isSet: boolean | null;
}) {
  const router = useRouter();
  const [retrying, retry] = useTransition();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  if (isSet === null)
    return (
      <SettingsGroup title="Sign in">
        <SettingsBlock>
          <Alert tone="warning" title="Your password settings couldn't load.">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={retrying}
              onClick={() => retry(() => router.refresh())}
            >
              Try again
            </Button>
          </Alert>
        </SettingsBlock>
      </SettingsGroup>
    );
  const hint = saved
    ? "Saved. Your other devices are signed out."
    : isSet
      ? "Sign in with it or with an email code."
      : "You sign in with email codes. Add a password to sign in without your inbox.";
  return (
    <SettingsGroup title="Sign in">
      <SettingsRow label="Password" hint={hint}>
        <IconAction
          icon={open ? Cancel01Icon : saved ? Tick02Icon : PencilEdit02Icon}
          // The pen turns into a check after a save; the hint says so in words.
          label={open ? "Cancel" : isSet ? "Change password" : "Set password"}
          aria-expanded={open}
          onClick={() => {
            setSaved(false);
            setOpen(!open);
          }}
        />
      </SettingsRow>
      <SettingsFold open={open}>
        <SettingsBlock>
          <PasswordForm
            email={email}
            login={login}
            isSet={isSet}
            onSaved={() => {
              setOpen(false);
              setSaved(true);
              showToast({
                type: "success",
                title: isSet ? "Password changed" : "Password set",
                description: "Your other devices are signed out.",
              });
              router.refresh();
            }}
          />
        </SettingsBlock>
      </SettingsFold>
    </SettingsGroup>
  );
}

/** Mounted only while open, so nothing typed outlives it. */
function PasswordForm({
  email,
  login,
  isSet,
  onSaved,
}: {
  email: string;
  login: string;
  isSet: boolean;
  onSaved: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [proof, setProof] = useState<Proof>(isSet ? "current_password" : "email_code");
  const [sent, setSent] = useState<{ resendAt: number; wait: number; expiresIn: number } | null>(
    null,
  );
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [current, setCurrent] = useState("");
  const [code, setCode] = useState("");
  const [next, setNext] = useState("");
  const [problem, setProblem] = useState<Problem>(null);
  const byCode = proof === "email_code";
  // A change keeps the new password in place while the proof above it swaps, a code refused or
  // not. A first password asks for it once a code is on its way.
  const ready = !byCode || sent !== null || isSet;

  // Focus moves once React has drawn the change that asked for it, so a field that was disabled
  // while saving is enabled again first. A new object each time, so asking twice works.
  const [focusTarget, setFocusTarget] = useState<{ name: Field } | null>(null);
  useEffect(() => {
    if (!focusTarget) return;
    const { name } = focusTarget;
    form.current
      ?.querySelector<HTMLInputElement>(
        name === "code" ? 'input[autocomplete="one-time-code"]' : `input[name="${name}"]`,
      )
      ?.focus();
  }, [focusTarget]);
  const focus = (name: Field) => setFocusTarget({ name });
  const fail = (field: Exclude<Field, "form">, text: string) => {
    setProblem({ field, text });
    focus(field);
  };
  const errorOf = (field: Field) => (problem?.field === field ? { error: problem.text } : {});
  const clear = (field: Field) => {
    if (problem?.field === field) setProblem(null);
  };

  /** Swaps the current password for an emailed code in the same place, sending it at once. */
  const useCode = () => {
    setProblem(null);
    setProof("email_code");
    if (!sent) void sendCode();
    else focus("code");
  };
  const useCurrent = () => {
    setProblem(null);
    setProof("current_password");
    focus("current");
  };

  const sendCode = async () => {
    if (sending) return;
    setSending(true);
    setProblem(null);
    try {
      const accepted = await requestPasswordCode();
      setCode("");
      setSent({
        resendAt: Date.now() + accepted.resend_after_seconds * 1000,
        wait: accepted.resend_after_seconds,
        expiresIn: accepted.expires_in_seconds,
      });
      focus("code");
    } catch (error) {
      if (leaveIfSignedOut(error)) return;
      // The toast alone says why and when to try again. The button stays to try with.
      showToast({ type: "error", title: "No code sent", description: failureMessage(error) });
    } finally {
      setSending(false);
    }
  };

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (saving || !ready) return;
    // No code yet: the save is the person asking for one.
    if (byCode && !sent) return void sendCode();
    setProblem(null);
    if (!byCode && !current) return fail("current", "Enter your current password.");
    if (byCode && !isWholeCode(code)) return fail("code", "Enter the 6 digit code.");
    const nextProblem = passwordProblem(next);
    if (nextProblem) return fail("next", nextProblem);
    const sentProof: PasswordProof = byCode
      ? { method: "email_code", code }
      : { method: "current_password", password: current };
    setSaving(true);
    try {
      await savePassword(sentProof, next);
      onSaved();
    } catch (error) {
      if (leaveIfSignedOut(error)) return;
      const field = FIELD_OF[errorCode(error) ?? ""] ?? "form";
      // A refused code is typed again, as at sign in; the new password stays.
      if (field === "code") setCode("");
      // A field's own words stay on it. A limit or an outage gets a toast alone, which can retry.
      if (field !== "form") return fail(field, failureMessage(error));
      showToast({
        type: "error",
        title: isSet ? "Password not changed" : "Password not set",
        description: failureMessage(error),
        action: { label: "Try again", onClick: () => form.current?.requestSubmit() },
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form ref={form} className={styles.form} onSubmit={save} noValidate>
      {/* Tells password managers whose password this is. */}
      <input
        className={styles.managerField}
        type="text"
        name="username"
        autoComplete="username"
        value={login}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
      />
      {byCode ? (
        <div key="code" className={styles.proof}>
          <p className={styles.prose}>
            {sent
              ? "Enter the code we sent to "
              : sending
                ? "Sending a code to "
                : "We'll email a code to "}
            <span className={styles.address} data-sensitive="">
              {email}
            </span>
            {sent || sending ? "." : " to confirm it's you."}
          </p>
          {sent || sending ? (
            <CodeEntry
              label="Code"
              value={code}
              onChange={(value) => {
                setCode(value);
                clear("code");
              }}
              onComplete={() => focus("next")}
              {...errorOf("code")}
              disabled={saving || !sent}
              resendAt={sent?.resendAt ?? null}
              resendWaitSeconds={sent?.wait ?? 0}
              resending={sending}
              onResend={sendCode}
              expiresInSeconds={sent?.expiresIn}
            />
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={sending}
              onClick={sendCode}
              className={styles.send}
            >
              Email me a code
            </Button>
          )}
          {isSet && (
            <button type="button" className={styles.swap} onClick={useCurrent}>
              Use your current password instead
            </button>
          )}
        </div>
      ) : (
        <div key="current" className={styles.proof}>
          <PasswordField
            name="current"
            label="Current password"
            autoComplete="current-password"
            value={current}
            readOnly={saving}
            {...errorOf("current")}
            onChange={(event) => {
              setCurrent(event.target.value);
              clear("current");
            }}
          />
          <button type="button" className={styles.swap} onClick={useCode}>
            Forgot it? Use an email code
          </button>
        </div>
      )}
      {ready && (
        <NewPassword
          name="next"
          label={isSet ? "New password" : "Password"}
          value={next}
          readOnly={saving}
          {...errorOf("next")}
          onValueChange={(value) => {
            setNext(value);
            clear("next");
          }}
        />
      )}
      {ready && (
        <div className={styles.actions}>
          <Button type="submit" size="sm" loading={saving}>
            Save password
          </Button>
        </div>
      )}
    </form>
  );
}
