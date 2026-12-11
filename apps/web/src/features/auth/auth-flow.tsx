"use client";

import { API_RATE_LIMITS, PASSWORDS_ENABLED } from "@dexera/api-client";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { PasswordField } from "@/components/arc/password-field/password-field";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { CodeEntry, isWholeCode } from "@/components/code-entry/code-entry";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { Icon } from "@/components/icon/icon";
import { NewPassword } from "@/components/new-password/new-password";
import { passwordProblem, usernameProblem } from "@/lib/credentials";
import { emailProblem } from "@/lib/email";
import { type AuthMode, afterSignIn, loginHref } from "@/lib/login";
import { SITE } from "@/lib/site";
import {
  type AuthFailure,
  type AuthField,
  type CodeSentResult,
  register,
  requestCode,
  resetPassword,
  type SignedInResult,
  signInWithPassword,
  verifyCode,
} from "./api";
import styles from "./auth-page.module.css";
import { type StepCustom, stepMotion } from "./step-motion";
import { Welcome } from "./welcome";

/** How sign in proves the person: an emailed code, or a password. */
type Method = "code" | "password";
type Busy = "send" | "resend" | "verify" | "password";
/** The step's form before any code is sent. */
type Form = "sign-in-form" | "sign-in-password" | "sign-up-form" | "reset-form";
type Errors = Partial<Record<AuthField, string>> & { form?: string };
/** A code on its way: to whom, when another may be sent, and how long it lasts. */
type Sent = { email: string; resendAt: number; resendWait: number; expiresIn: number };

const RESEND_SECONDS: number = API_RATE_LIMITS.resend_code.quotas[0].seconds;
const METHODS = [
  { value: "code", label: "Email code" },
  { value: "password", label: "Password" },
] satisfies { value: Method; label: string }[];

const HEADINGS = {
  "sign-in": `Sign in to ${SITE.name}`,
  "sign-up": "Create your account",
} satisfies Record<AuthMode, string>;

/** What each form says under its heading: what the person gets, never how the form works. */
const LEDES = {
  "sign-in-form": "Pick up your charts, trades and strategies where you left them.",
  "sign-in-password": "Pick up your charts, trades and strategies where you left them.",
  "sign-up-form": "Chart markets, trade on DEXs and test strategies in one place.",
  "reset-form": "Enter your email and we'll send you a code to choose a new password.",
} satisfies Record<Form, string>;

/**
 * Sign in and sign up in one flow, so switching keeps what was typed. Sign in takes an emailed
 * code or a password; sign up takes a username, an address and a password, then a code that
 * proves the address. A forgotten password is reset with an emailed code and a new password.
 * Success goes straight to `next` or the dashboard.
 */
export function AuthFlow({
  initialMode,
  next,
  onModeChange,
}: {
  initialMode: AuthMode;
  next: Route | null;
  onModeChange: (mode: AuthMode) => void;
}) {
  const router = useRouter();
  const reduce = !!useReducedMotion();
  const [mode, setMode] = useState(initialMode);
  const [method, setMethod] = useState<Method>("code");
  /** Resetting a forgotten password, from sign in's password method. */
  const [resetting, setResetting] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const [direction, setDirection] = useState(1);
  const [email, setEmail] = useState("");
  const [login, setLogin] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<Busy | null>(null);
  const [welcome, setWelcome] = useState<{ name: string; created: boolean } | null>(null);
  const [status, setStatus] = useState("");
  const { cooldown, ended, hold } = useCooldown();
  /** What was typed when a limit refused it: the same again stays held, anything else may go. */
  const [heldFor, setHeldFor] = useState<string | null>(null);
  /** Bumped by every change of direction, so a reply to an earlier request is ignored. */
  const generation = useRef(0);
  const focusNext = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const signingUp = mode === "sign-up";
  const reset = !signingUp && resetting && PASSWORDS_ENABLED;
  const usePassword = !signingUp && !reset && method === "password" && PASSWORDS_ENABLED;
  const form: Form = reset
    ? "reset-form"
    : signingUp
      ? "sign-up-form"
      : usePassword
        ? "sign-in-password"
        : "sign-in-form";
  const step = welcome ? "welcome" : sent ? (reset ? "reset-code" : "code") : form;
  const inputs = signingUp
    ? `up:${email.trim().toLowerCase()}`
    : usePassword
      ? `pw:${login.trim().toLowerCase()}`
      : `${reset ? "reset" : "code"}:${email.trim().toLowerCase()}`;
  const held = !!cooldown && heldFor === inputs;
  const custom: StepCustom = { direction, reduce };

  // Focus lands on the field a step or a refusal asks for, once React has drawn it.
  useEffect(() => {
    const name = focusNext.current;
    focusNext.current = null;
    if (!name) return;
    const target =
      name === "code"
        ? root.current?.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]')
        : root.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    target?.focus();
  });

  function settle() {
    generation.current += 1;
    setBusy(null);
  }
  /** Runs `then` with a reply only if nothing changed direction meanwhile. */
  async function current<T>(reply: Promise<T>, then: (value: T) => void) {
    const asked = generation.current;
    const value = await reply;
    if (generation.current === asked) then(value);
  }
  function focus(name: string) {
    focusNext.current = name;
  }

  function refuse(failure: AuthFailure, fallbackField?: AuthField) {
    setBusy(null);
    // A limit announces itself and its end through the notice, so it isn't said twice here.
    setStatus(failure.cooldown ? "" : failure.message);
    if (failure.cooldown) {
      hold(failure.cooldown);
      setHeldFor(inputs);
      return;
    }
    const field = failure.field ?? fallbackField;
    setErrors(field ? { [field]: failure.message } : { form: failure.message });
    if (field) focus(field === "login" ? "username" : field);
  }

  function switchMode(to: AuthMode) {
    if (to === mode) return;
    settle();
    setMode(to);
    setResetting(false);
    setSent(null);
    setErrors({});
    setCode("");
    setPassword("");
    setDirection(to === "sign-up" ? 1 : -1);
    setStatus(HEADINGS[to]);
    focus(to === "sign-up" ? "username" : "email");
    onModeChange(to);
  }

  function switchMethod(to: Method) {
    if (to === method) return;
    settle();
    setMethod(to);
    setErrors({});
    // An address typed for one way is the login for the other, and the reverse.
    if (to === "password" && !login && email) setLogin(email);
    if (to === "code" && login.includes("@")) setEmail(login);
    setDirection(to === "password" ? 1 : -1);
    focus(to === "password" ? (login || email ? "password" : "username") : "email");
  }

  /** Opens the reset form, or leaves it for the password sign in, keeping the address. */
  function switchReset(to: boolean) {
    settle();
    setResetting(to);
    setSent(null);
    setErrors({});
    setCode("");
    setPassword("");
    if (to && !email && login.includes("@")) setEmail(login);
    if (!to) setMethod("password");
    setDirection(to ? 1 : -1);
    setStatus(to ? "Reset your password" : HEADINGS["sign-in"]);
    focus(to ? "email" : "password");
  }

  function codeSent(address: string, result: CodeSentResult) {
    if (!result.ok) return refuse(result, "email");
    setBusy(null);
    setErrors({});
    setCode("");
    setDirection(1);
    setSent({
      email: address,
      resendAt: Date.now() + result.resendAfterSeconds * 1000,
      resendWait: result.resendAfterSeconds,
      expiresIn: result.expiresInSeconds,
    });
    setStatus(`Code sent to ${address}`);
    focus("code");
  }

  function signedIn(result: SignedInResult, fallbackField: AuthField) {
    if (!result.ok) {
      // Sign up's details can be refused at the last step: go back to them, keeping the rest.
      if (
        sent &&
        !reset &&
        (result.field === "username" || result.field === "password" || result.field === "email")
      ) {
        setSent(null);
        setDirection(-1);
      }
      if (result.field === "code" || (!result.field && sent)) setCode(result.cooldown ? code : "");
      return refuse(result, fallbackField);
    }
    setBusy(null);
    setWelcome({ name: result.name, created: result.created });
    setStatus(`${result.created ? "Account created" : "Signed in"}. Opening your dashboard.`);
    // No screen in between: the dashboard loads while the welcome plays.
    router.replace(afterSignIn(next));
  }

  function submitDetails(event: FormEvent) {
    event.preventDefault();
    if (busy || held) return;
    const address = email.trim().toLowerCase();
    const problems: Errors = {};
    if (signingUp) {
      const name = usernameProblem(username);
      if (name) problems.username = name;
    }
    const mail = emailProblem(email);
    if (mail) problems.email = mail;
    if (signingUp) {
      const word = passwordProblem(password);
      if (word) problems.password = word;
    }
    const first = (["username", "email", "password"] as const).find((field) => problems[field]);
    if (first) {
      setErrors(problems);
      setStatus(problems[first] ?? "");
      return focus(first);
    }
    setErrors({});
    setBusy("send");
    setStatus("Sending a code");
    void current(requestCode(address, codeIntent()), (result) => codeSent(address, result));
  }

  /** What a code asked for now is for: a sign up's name, a reset, or a sign in. */
  function codeIntent() {
    return signingUp ? { username: username.trim() } : { reset };
  }

  function submitPassword(event: FormEvent) {
    event.preventDefault();
    if (busy || held) return;
    const problems: Errors = {};
    if (!login.trim()) problems.login = "Enter your username or email.";
    if (!password) problems.password = "Enter your password.";
    if (problems.login || problems.password) {
      setErrors(problems);
      return focus(problems.login ? "username" : "password");
    }
    setErrors({});
    setBusy("password");
    setStatus("Signing in");
    void current(signInWithPassword(login.trim(), password), (result) =>
      signedIn(result, "password"),
    );
  }

  /** A reset takes the code and the new password together. */
  function submitReset(event: FormEvent) {
    event.preventDefault();
    if (!sent || busy || welcome) return;
    const problems: Errors = {};
    if (!isWholeCode(code)) problems.code = "Enter all 6 digits.";
    const word = passwordProblem(password);
    if (word) problems.password = word;
    if (problems.code || problems.password) {
      setErrors(problems);
      setStatus(problems.code ?? problems.password ?? "");
      return focus(problems.code ? "code" : "password");
    }
    setErrors({});
    setBusy("verify");
    setStatus("Resetting your password");
    void current(resetPassword(sent.email, code, password), (result) => signedIn(result, "code"));
  }

  function verify(value: string) {
    if (!sent || busy === "verify" || welcome) return;
    if (!isWholeCode(value)) {
      setErrors({ code: "Enter all 6 digits." });
      return focus("code");
    }
    setErrors({});
    setBusy("verify");
    setStatus("Checking the code");
    const reply = signingUp
      ? register({ email: sent.email, username: username.trim(), password }, value)
      : verifyCode(sent.email, value);
    void current(reply, (result) => signedIn(result, "code"));
  }

  function resend() {
    if (!sent || busy) return;
    setBusy("resend");
    setErrors({});
    setCode("");
    setStatus("Sending a new code");
    void current(requestCode(sent.email, codeIntent()), (result) => {
      if (!result.ok) {
        setBusy(null);
        setStatus(result.message);
        // A limit counts down on the resend itself, where the next try would be.
        if (result.cooldown) setSent({ ...sent, resendAt: result.cooldown.until });
        setErrors({ code: result.message });
        return focus("code");
      }
      codeSent(sent.email, result);
      setStatus("New code sent");
    });
  }

  function editDetails() {
    settle();
    setSent(null);
    setErrors({});
    setDirection(-1);
    setStatus(signingUp ? "Edit your details" : "Edit your email");
    if (reset) setPassword("");
    focus("email");
  }

  const heading = (
    <AnimatePresence mode="wait" initial={false} custom={custom}>
      {step === "welcome" ? null : sent ? (
        <motion.div
          key="code-heading"
          className={styles.heading}
          custom={custom}
          variants={stepMotion}
          initial="enter"
          animate="center"
          exit="exit"
        >
          <h1>Check your inbox</h1>
          <p>
            Enter the 6 digit code we sent to{" "}
            <span className={styles.address} data-sensitive="">
              {sent.email}
            </span>
            {reset ? ", then choose a new password." : "."}
          </p>
        </motion.div>
      ) : (
        <motion.div
          key={reset ? "reset-heading" : `${mode}-heading`}
          className={styles.heading}
          custom={custom}
          variants={stepMotion}
          initial="enter"
          animate="center"
          exit="exit"
        >
          <h1>{reset ? "Reset your password" : HEADINGS[mode]}</h1>
          <p>{LEDES[form]}</p>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <div ref={root} className={styles.flow}>
      {heading}
      <AnimatePresence mode="popLayout" initial={false} custom={custom}>
        <motion.div
          key={step}
          className={styles.step}
          custom={custom}
          variants={stepMotion}
          initial="enter"
          animate="center"
          exit="exit"
        >
          {step === "welcome" && welcome && <Welcome {...welcome} />}

          {step === "code" && sent && (
            <form
              className={styles.form}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                verify(code);
              }}
            >
              <button type="button" className={styles.back} onClick={editDetails}>
                <Icon icon={ArrowLeft01Icon} size={14} />
                {signingUp ? "Edit your details" : "Use another email"}
              </button>
              <CodeEntry
                value={code}
                onChange={(value) => {
                  setCode(value);
                  if (errors.code) setErrors({});
                }}
                onComplete={verify}
                {...(errors.code ? { error: errors.code } : {})}
                disabled={busy === "verify"}
                resendAt={sent.resendAt}
                resendWaitSeconds={sent.resendWait || RESEND_SECONDS}
                resending={busy === "resend"}
                onResend={resend}
                expiresInSeconds={sent.expiresIn}
              />
              <Button type="submit" className={styles.wide} loading={busy === "verify"}>
                {signingUp ? "Create account" : "Sign in"}
              </Button>
            </form>
          )}

          {step === "reset-form" && (
            <form
              className={styles.form}
              noValidate
              onSubmit={submitDetails}
              aria-busy={busy === "send"}
            >
              <button type="button" className={styles.back} onClick={() => switchReset(false)}>
                <Icon icon={ArrowLeft01Icon} size={14} />
                Back to sign in
              </button>
              <Input
                label="Email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="name@example.com"
                value={email}
                readOnly={busy === "send"}
                {...(errors.email ? { error: errors.email } : {})}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (errors.email) setErrors({});
                }}
              />
              <Button
                type="submit"
                className={styles.wide}
                loading={busy === "send"}
                aria-disabled={held || undefined}
              >
                Email me a code
              </Button>
            </form>
          )}

          {step === "reset-code" && sent && (
            <form
              className={styles.form}
              noValidate
              onSubmit={submitReset}
              aria-busy={busy === "verify"}
            >
              <button type="button" className={styles.back} onClick={editDetails}>
                <Icon icon={ArrowLeft01Icon} size={14} />
                Use another email
              </button>
              <CodeEntry
                value={code}
                onChange={(value) => {
                  setCode(value);
                  if (errors.code) setErrors(({ code: _, ...rest }) => rest);
                }}
                // A whole code moves on to the new password rather than sending anything.
                onComplete={() => focus("password")}
                {...(errors.code ? { error: errors.code } : {})}
                disabled={busy === "verify"}
                resendAt={sent.resendAt}
                resendWaitSeconds={sent.resendWait || RESEND_SECONDS}
                resending={busy === "resend"}
                onResend={resend}
                expiresInSeconds={sent.expiresIn}
              />
              <NewPassword
                label="New password"
                name="password"
                value={password}
                readOnly={busy === "verify"}
                {...(errors.password ? { error: errors.password } : {})}
                onValueChange={(value) => {
                  setPassword(value);
                  if (errors.password) setErrors(({ password: _, ...rest }) => rest);
                }}
              />
              <Button type="submit" className={styles.wide} loading={busy === "verify"}>
                Reset password
              </Button>
            </form>
          )}

          {step === "sign-in-form" && (
            <form
              className={styles.form}
              noValidate
              onSubmit={submitDetails}
              aria-busy={busy === "send"}
            >
              {PASSWORDS_ENABLED && (
                <SegmentedControl
                  label="Sign in with"
                  options={METHODS}
                  value={method}
                  onValueChange={(value) => switchMethod(value as Method)}
                  className={styles.methods}
                />
              )}
              <Input
                label="Email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="name@example.com"
                value={email}
                readOnly={busy === "send"}
                {...(errors.email ? { error: errors.email } : {})}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (errors.email) setErrors({});
                }}
              />
              <Button
                type="submit"
                className={styles.wide}
                loading={busy === "send"}
                aria-disabled={held || undefined}
              >
                Email me a code
              </Button>
            </form>
          )}

          {step === "sign-in-password" && (
            <form
              className={styles.form}
              noValidate
              onSubmit={submitPassword}
              aria-busy={busy === "password"}
            >
              <SegmentedControl
                label="Sign in with"
                options={METHODS}
                value={method}
                onValueChange={(value) => switchMethod(value as Method)}
                className={styles.methods}
              />
              <Input
                label="Username or email"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={login}
                readOnly={busy === "password"}
                {...(errors.login ? { error: errors.login } : {})}
                onChange={(event) => {
                  setLogin(event.target.value);
                  if (errors.login) setErrors({});
                }}
              />
              <div className={styles.passwordRow}>
                <PasswordField
                  label="Password"
                  name="password"
                  autoComplete="current-password"
                  value={password}
                  readOnly={busy === "password"}
                  {...(errors.password ? { error: errors.password } : {})}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (errors.password) setErrors({});
                  }}
                />
                <button
                  type="button"
                  className={`${styles.inline} ${styles.forgot}`}
                  onClick={() => switchReset(true)}
                >
                  Forgot password?
                </button>
              </div>
              <Button
                type="submit"
                className={styles.wide}
                loading={busy === "password"}
                aria-disabled={held || undefined}
              >
                Sign in
              </Button>
            </form>
          )}

          {step === "sign-up-form" && (
            <form
              className={styles.form}
              noValidate
              onSubmit={submitDetails}
              aria-busy={busy === "send"}
            >
              <Input
                label="Username"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="satoshi"
                value={username}
                readOnly={busy === "send"}
                {...(errors.username ? { error: errors.username } : {})}
                onChange={(event) => {
                  setUsername(event.target.value);
                  if (errors.username) setErrors({});
                }}
              />
              <Input
                label="Email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="name@example.com"
                value={email}
                readOnly={busy === "send"}
                {...(errors.email ? { error: errors.email } : {})}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (errors.email) setErrors({});
                }}
              />
              <NewPassword
                label="Password"
                name="password"
                value={password}
                readOnly={busy === "send"}
                {...(errors.password ? { error: errors.password } : {})}
                onValueChange={(value) => {
                  setPassword(value);
                  if (errors.password) setErrors({});
                }}
              />
              <Button
                type="submit"
                className={styles.wide}
                loading={busy === "send"}
                aria-disabled={held || undefined}
              >
                Continue
              </Button>
            </form>
          )}
        </motion.div>
      </AnimatePresence>

      {!welcome && (
        <>
          {errors.form && (
            <p className={styles.formError} role="alert">
              {errors.form}
            </p>
          )}
          <CooldownNotice cooldown={held ? cooldown : null} ended={ended} />
          <p className={styles.switch}>
            {signingUp ? "Have an account?" : `New to ${SITE.name}?`}{" "}
            <a
              href={loginHref(next ?? undefined, { mode: signingUp ? "sign-in" : "sign-up" })}
              className={styles.inline}
              onClick={(event) => {
                event.preventDefault();
                switchMode(signingUp ? "sign-in" : "sign-up");
              }}
            >
              {signingUp ? "Sign in" : "Create an account"}
            </a>
          </p>
        </>
      )}
      <p className={styles.srOnly} role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
