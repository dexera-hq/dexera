"use client";

import { API_LIMITS, isEmailCodeAccepted } from "@dexera/api-client";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { PasswordField } from "@/components/arc/password-field/password-field";
import {
  IconAction,
  type RowNotice,
  SettingsBlock,
  SettingsEditRow,
  SettingsGroup,
} from "@/components/settings-list/settings-list";
import { passwordProblem } from "@/lib/credentials";
import { isSignedIn, WEB_API } from "@/lib/web-api";
import { errorCode, webJson } from "@/lib/web-client";
import { settingsFailure } from "./failure";
import styles from "./settings.module.css";

type Field = "current" | "code" | "next" | "form";
type Problem = { field: Field; text: string } | null;

/** Setting or changing the password. `isSet` is null when the API could not say. */
export function PasswordSettings({ email, isSet }: { email: string; isSet: boolean | null }) {
  const router = useRouter();
  const [retrying, retry] = useTransition();
  return (
    <SettingsGroup
      title="Security"
      description="Sign in with a code sent to your email, or with a password."
    >
      {isSet === null ? (
        <SettingsBlock>
          <Alert tone="danger" title="Password settings couldn't be loaded">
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
      ) : (
        <PasswordRow email={email} isSet={isSet} />
      )}
    </SettingsGroup>
  );
}

function PasswordRow({ email, isSet }: { email: string; isSet: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<RowNotice>(null);
  return (
    <SettingsEditRow
      label="Password"
      hint={
        isSet
          ? "Changing it signs you out everywhere else."
          : "Without one, you sign in with email codes."
      }
      value={open ? undefined : isSet ? <Dots /> : "Not set"}
      action={isSet ? "Change" : "Set"}
      open={open}
      busy={busy}
      onOpenChange={(next) => {
        setNotice(null);
        setOpen(next);
      }}
      notice={notice}
    >
      <PasswordForm
        email={email}
        isSet={isSet}
        busy={busy}
        setBusy={setBusy}
        onSaved={() => {
          setOpen(false);
          setNotice({
            tone: "success",
            text: "Password saved. Your other sessions are signed out.",
          });
          router.refresh();
        }}
      />
    </SettingsEditRow>
  );
}

/** A password at rest: never its length, which nobody knows. */
function Dots() {
  return (
    <span className={styles.dots} role="img" aria-label="Set">
      {"•".repeat(10)}
    </span>
  );
}

/** Mounted only while open, so nothing typed outlives it. */
function PasswordForm({
  email,
  isSet,
  busy,
  setBusy,
  onSaved,
}: {
  email: string;
  isSet: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onSaved: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [method, setMethod] = useState<"current_password" | "email_code">(
    isSet ? "current_password" : "email_code",
  );
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);
  const [current, setCurrent] = useState("");
  const [code, setCode] = useState("");
  const [next, setNext] = useState("");
  const [problem, setProblem] = useState<Problem>(null);
  const byCode = method === "email_code";
  const ready = !byCode || sent;

  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  const focusField = (name: Field) =>
    requestAnimationFrame(() =>
      form.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.focus(),
    );
  const errorOf = (field: Field) => (problem?.field === field ? { error: problem.text } : {});
  const fail = (field: Field, text: string) => {
    setProblem({ field, text });
    focusField(field);
  };

  const sendCode = async () => {
    if (sending) return;
    setSending(true);
    setProblem(null);
    try {
      const accepted = await webJson(WEB_API.accountPasswordCode, isEmailCodeAccepted, {
        method: "POST",
        expect: 202,
      });
      setCode("");
      setSent(true);
      setWait(accepted.resend_after_seconds);
      focusField("code");
    } catch (error) {
      setProblem({ field: "form", text: settingsFailure(error) });
    } finally {
      setSending(false);
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !ready) return;
    setProblem(null);
    if (!byCode && !current) return fail("current", "Enter your current password.");
    if (byCode && !/^\d{6}$/.test(code)) return fail("code", "Enter the 6 digit code.");
    const nextProblem = passwordProblem(next);
    if (nextProblem) return fail("next", nextProblem);
    setBusy(true);
    try {
      await webJson(WEB_API.accountPassword, isSignedIn, {
        method: "PUT",
        json: {
          proof: byCode
            ? { method: "email_code", code }
            : { method: "current_password", password: current },
          new_password: next,
        },
      });
      onSaved();
    } catch (error) {
      const field = (
        {
          wrong_current_password: "current",
          invalid_code: "code",
          too_many_attempts: "code",
          invalid_password: "next",
          password_unchanged: "next",
        } as Record<string, Field>
      )[errorCode(error) ?? ""];
      fail(field ?? "form", settingsFailure(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form ref={form} className={styles.fields} onSubmit={save} noValidate>
      {/* Tells password managers whose password this is. */}
      <input
        className={styles.managerField}
        type="text"
        autoComplete="username"
        value={email}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
      />
      {byCode ? (
        <>
          <p className={styles.prose} role="status">
            {sent ? "We sent a sign-in code to " : "Confirm it's you with a code sent to "}
            <span className={styles.address} data-sensitive>
              {email}
            </span>
            .
          </p>
          {sent && (
            <Input
              name="code"
              label="Code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              readOnly={busy}
              {...errorOf("code")}
              onChange={(event) => {
                setCode(event.target.value.replace(/\D/g, ""));
                setProblem(null);
              }}
            />
          )}
        </>
      ) : (
        <PasswordField
          name="current"
          label="Current password"
          autoComplete="current-password"
          value={current}
          readOnly={busy}
          {...errorOf("current")}
          onChange={(event) => {
            setCurrent(event.target.value);
            setProblem(null);
          }}
        />
      )}
      {ready && (
        <PasswordField
          name="next"
          label="New password"
          description={`At least ${API_LIMITS.password_min_chars} characters.`}
          autoComplete="new-password"
          value={next}
          readOnly={busy}
          {...errorOf("next")}
          onChange={(event) => {
            setNext(event.target.value);
            setProblem(null);
          }}
        />
      )}
      {problem?.field === "form" && (
        <p className={styles.error} role="alert">
          {problem.text}
        </p>
      )}
      <div className={styles.actions}>
        {!ready && (
          <TextAction busy={sending} onClick={sendCode}>
            Email me a code
          </TextAction>
        )}
        {byCode && sent && (
          <TextAction busy={sending} disabled={busy || wait > 0} onClick={sendCode}>
            {wait > 0 ? `Resend in ${wait} s` : "Resend code"}
          </TextAction>
        )}
        {isSet && !sent && (
          <TextAction
            disabled={busy || sending}
            onClick={() => {
              setProblem(null);
              setMethod(byCode ? "current_password" : "email_code");
              if (byCode) focusField("current");
            }}
          >
            {byCode ? "Use current password" : "Use an email code"}
          </TextAction>
        )}
        {ready && (
          <span className={styles.commit}>
            <IconAction
              type="submit"
              variant="primary"
              icon={Tick02Icon}
              label="Save password"
              loading={busy}
            />
          </span>
        )}
      </div>
    </form>
  );
}

/** A choice inside the form, written as text so only the check reads as the way to save. */
function TextAction({
  busy = false,
  disabled = false,
  onClick,
  children,
}: {
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={styles.textAction}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
