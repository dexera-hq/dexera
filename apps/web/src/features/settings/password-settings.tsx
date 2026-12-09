"use client";

import { API_LIMITS } from "@dexera/api-client";
import { Cancel01Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { OtpInput } from "@/components/arc/otp-input/otp-input";
import { PasswordField } from "@/components/arc/password-field/password-field";
import { failureReason } from "@/components/cooldown/failure-reason";
import {
  IconAction,
  SettingsBlock,
  SettingsFold,
  SettingsGroup,
  SettingsRow,
} from "@/components/settings-list/settings-list";
import { passwordProblem } from "@/lib/credentials";
import { leaveIfSignedOut } from "@/lib/login";
import { errorCode, failureMessage } from "@/lib/web-client";
import { type PasswordProof, requestPasswordCode, savePassword } from "./api";
import styles from "./password-settings.module.css";

type Field = "current" | "code" | "next" | "form";
type Problem = { field: Field; text: ReactNode } | null;

/** Where each refusal belongs, so what is wrong stays on its field. */
const FIELD_OF: Partial<Record<string, Field>> = {
  wrong_current_password: "current",
  invalid_code: "code",
  too_many_attempts: "code",
  invalid_password: "next",
  password_unchanged: "next",
};

/**
 * The account's password: set a first one, or change it. `isSet` is null when the API could not
 * say. A first password always takes an emailed code (ADR 0024).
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
      ? "Sign in with it or with an email code"
      : "Not set. You sign in with email codes.";
  return (
    <SettingsGroup title="Sign in">
      <SettingsRow label="Password" hint={hint}>
        <IconAction
          icon={open ? Cancel01Icon : PencilEdit02Icon}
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
  const [byCode, setByCode] = useState(!isSet);
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [wait, setWait] = useState(0);
  const [current, setCurrent] = useState("");
  const [code, setCode] = useState("");
  const [next, setNext] = useState("");
  const [problem, setProblem] = useState<Problem>(null);
  const ready = !byCode || sent;

  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  const focus = (name: Field) =>
    requestAnimationFrame(() =>
      form.current
        ?.querySelector<HTMLInputElement>(
          // The code's first slot, where a new code is typed again from the start.
          name === "code" ? `input[aria-label^="Code, digit 1 "]` : `input[name="${name}"]`,
        )
        ?.focus(),
    );
  const fail = (field: Field, text: ReactNode) => {
    setProblem({ field, text });
    if (field !== "form") focus(field);
  };
  const errorOf = (field: Field) =>
    problem?.field === field && typeof problem.text === "string" ? { error: problem.text } : {};

  const sendCode = async () => {
    if (sending) return;
    setSending(true);
    setProblem(null);
    try {
      const accepted = await requestPasswordCode();
      setCode("");
      setSent(true);
      setWait(accepted.resend_after_seconds);
    } catch (error) {
      if (!leaveIfSignedOut(error)) fail("form", failureReason(error));
    } finally {
      setSending(false);
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !ready) return;
    setProblem(null);
    if (!byCode && !current) return fail("current", "Enter your current password.");
    if (byCode && !/^\d{6}$/.test(code)) return fail("code", "Enter the 6 digit code.");
    const nextProblem = passwordProblem(next);
    if (nextProblem) return fail("next", nextProblem);
    const proof: PasswordProof = byCode
      ? { method: "email_code", code }
      : { method: "current_password", password: current };
    setSaving(true);
    try {
      await savePassword(proof, next);
      onSaved();
    } catch (error) {
      if (leaveIfSignedOut(error)) return;
      const field = FIELD_OF[errorCode(error) ?? ""] ?? "form";
      // A refused code is typed again, as at sign in; the new password stays.
      if (field === "code") setCode("");
      // A field's own words stay on it; a limit or an outage counts down or says so below.
      fail(field, field === "form" ? failureReason(error) : failureMessage(error));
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
        <>
          <p className={styles.prose} role="status">
            {sent ? "Enter the code we sent to " : "Confirm it's you with a code sent to "}
            <span className={styles.address} data-sensitive="">
              {email}
            </span>
          </p>
          {sent && (
            <OtpInput
              label="Code"
              value={code}
              onChange={(value) => {
                setCode(value);
                if (problem?.field === "code") setProblem(null);
              }}
              autoFocus
              disabled={saving}
              {...errorOf("code")}
            />
          )}
        </>
      ) : (
        <PasswordField
          name="current"
          label="Current password"
          autoComplete="current-password"
          value={current}
          readOnly={saving}
          {...errorOf("current")}
          onChange={(event) => {
            setCurrent(event.target.value);
            if (problem?.field === "current") setProblem(null);
          }}
        />
      )}
      {ready && (
        <PasswordField
          name="next"
          label="New password"
          description={`At least ${API_LIMITS.password_min_chars} characters`}
          autoComplete="new-password"
          value={next}
          readOnly={saving}
          {...errorOf("next")}
          onChange={(event) => {
            setNext(event.target.value);
            if (problem?.field === "next") setProblem(null);
          }}
        />
      )}
      {problem && (problem.field === "form" || typeof problem.text !== "string") && (
        <p className={styles.error} role="alert">
          {problem.text}
        </p>
      )}
      <div className={styles.actions}>
        {byCode && !sent && (
          <Button type="button" variant="secondary" size="sm" loading={sending} onClick={sendCode}>
            Email me a code
          </Button>
        )}
        {byCode && sent && (
          <button
            type="button"
            className={styles.textAction}
            disabled={sending || saving || wait > 0}
            aria-busy={sending || undefined}
            onClick={sendCode}
          >
            {wait > 0 ? `Resend code in ${wait} s` : "Resend code"}
          </button>
        )}
        {isSet && !sent && (
          <button
            type="button"
            className={styles.textAction}
            disabled={sending || saving}
            onClick={() => {
              setProblem(null);
              setByCode(!byCode);
              if (byCode) focus("current");
            }}
          >
            {byCode ? "Use my current password" : "Use an email code instead"}
          </button>
        )}
        {ready && (
          <Button type="submit" size="sm" loading={saving} className={styles.save}>
            Save password
          </Button>
        )}
      </div>
    </form>
  );
}
