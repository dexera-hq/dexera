"use client";

import { PASSWORDS_ENABLED } from "@dexera/api-client";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { PasswordField } from "@/components/arc/password-field/password-field";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { CodeEntry } from "@/components/code-entry/code-entry";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { Icon } from "@/components/icon/icon";
import { NewPassword } from "@/components/new-password/new-password";
import { passwordProblem, usernameProblem } from "@/lib/credentials";
import { emailProblem } from "@/lib/email";
import { CODE_LENGTH, codeProblem, heldUntil, type SentCode } from "@/lib/email-code";
import { type AuthMode, afterSignIn, loginHref } from "@/lib/login";
import { SITE } from "@/lib/site";
import { useFieldFocus } from "@/lib/use-field-focus";
import {
  type AuthFailure,
  type AuthField,
  type CodeIntent,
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
type Errors = { [Field in AuthField | "form"]?: string | undefined };
/** A code on its way, and the address it went to. */
type Sent = SentCode & { email: string };

/** The input each field is typed in: the password sign in files its login as a username. */
const LOGIN_INPUT = "username";
const inputOf = (field: AuthField): string => (field === "login" ? LOGIN_INPUT : field);

/** How an address or login is compared: what was typed when a limit refused it stays held. */
const normal = (value: string) => value.trim().toLowerCase();

const METHODS = [
  { value: "code", label: "Email code" },
  { value: "password", label: "Password" },
] satisfies { value: Method; label: string }[];

const HEADINGS = {
  "sign-in": `Sign in to ${SITE.name}`,
  "sign-up": "Create your account",
} satisfies Record<AuthMode, string>;

const RESET_HEADING = "Reset your password";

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
  const root = useRef<HTMLDivElement>(null);
  const focus = useFieldFocus<string>(root);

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
    ? `up:${normal(email)}`
    : usePassword
      ? `pw:${normal(login)}`
      : `${reset ? "reset" : "code"}:${normal(email)}`;
  const held = !!cooldown && heldFor === inputs;
  const custom: StepCustom = { direction, reduce };

  /** A field's error, if it has one, as its input takes it. */
  const errorOf = (field: AuthField) => (errors[field] ? { error: errors[field] } : {});
  /** Typing in a field clears what was said about it, and about the form as a whole. */
  const edit = (field: AuthField, set: (value: string) => void) => (value: string) => {
    set(value);
    if (errors[field] || errors.form) setErrors(({ [field]: _, form: _form, ...rest }) => rest);
  };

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

  /** Shows every problem and focuses the first in `order`. True when there is one. */
  function invalid(problems: Errors, order: readonly AuthField[]): boolean {
    const first = order.find((field) => problems[field]);
    if (!first) return false;
    setErrors(problems);
    setStatus(problems[first] ?? "");
    focus(inputOf(first));
    return true;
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
    if (field) focus(inputOf(field));
  }

  /** Moves to another form, dropping the code, its errors and any reply still on its way. */
  function leave(to: { direction: number; status: string; focus: string }) {
    settle();
    setSent(null);
    setErrors({});
    setCode("");
    setDirection(to.direction);
    setStatus(to.status);
    focus(to.focus);
  }

  function switchMode(to: AuthMode) {
    if (to === mode) return;
    setMode(to);
    setResetting(false);
    setPassword("");
    leave({
      direction: to === "sign-up" ? 1 : -1,
      status: HEADINGS[to],
      focus: to === "sign-up" ? "username" : "email",
    });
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
    focus(to === "password" ? (login || email ? "password" : LOGIN_INPUT) : "email");
  }

  /** Opens the reset form, or leaves it for the password sign in, keeping the address. */
  function switchReset(to: boolean) {
    setResetting(to);
    setPassword("");
    if (to && !email && login.includes("@")) setEmail(login);
    if (!to) setMethod("password");
    leave({
      direction: to ? 1 : -1,
      status: to ? RESET_HEADING : HEADINGS["sign-in"],
      focus: to ? "email" : "password",
    });
  }

  /** Back from the code to the details it was sent for. */
  function editDetails() {
    if (reset) setPassword("");
    leave({
      direction: -1,
      status: signingUp ? "Edit your details" : "Edit your email",
      focus: "email",
    });
  }

  /** What a code asked for now is for. */
  function codeIntent(): CodeIntent {
    if (signingUp) return { purpose: "sign-up", username: username.trim() };
    return { purpose: reset ? "reset" : "sign-in" };
  }

  function codeSent(address: string, result: CodeSentResult) {
    if (!result.ok) return refuse(result, "email");
    setBusy(null);
    setErrors({});
    setCode("");
    setDirection(1);
    setSent({ ...result.sent, email: address });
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
    const problems: Errors = {
      username: signingUp ? usernameProblem(username) : undefined,
      email: emailProblem(email),
      password: signingUp ? passwordProblem(password) : undefined,
    };
    if (invalid(problems, ["username", "email", "password"])) return;
    const address = normal(email);
    setErrors({});
    setBusy("send");
    setStatus("Sending a code");
    void current(requestCode(address, codeIntent()), (result) => codeSent(address, result));
  }

  function submitPassword(event: FormEvent) {
    event.preventDefault();
    if (busy || held) return;
    const problems: Errors = {
      login: login.trim() ? undefined : "Enter your username or email.",
      password: password ? undefined : "Enter your password.",
    };
    if (invalid(problems, ["login", "password"])) return;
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
    const problems: Errors = { code: codeProblem(code), password: passwordProblem(password) };
    if (invalid(problems, ["code", "password"])) return;
    setErrors({});
    setBusy("verify");
    setStatus("Resetting your password");
    void current(resetPassword(sent.email, code, password), (result) => signedIn(result, "code"));
  }

  function verify(value: string) {
    if (!sent || busy === "verify" || welcome) return;
    if (invalid({ code: codeProblem(value) }, ["code"])) return;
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
        if (result.cooldown) setSent(heldUntil(sent, result.cooldown.until));
        setErrors({ code: result.message });
        return focus("code");
      }
      codeSent(sent.email, result);
      setStatus("New code sent");
    });
  }

  /** The emailed code's slots. A whole code goes to `onComplete`. */
  const codeEntry = (onComplete: (value: string) => void) => (
    <CodeEntry
      value={code}
      onChange={edit("code", setCode)}
      onComplete={onComplete}
      {...errorOf("code")}
      disabled={busy === "verify"}
      sent={sent}
      resending={busy === "resend"}
      onResend={resend}
    />
  );

  const emailInput = (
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
      {...errorOf("email")}
      onChange={(event) => edit("email", setEmail)(event.target.value)}
    />
  );

  const methodSwitch = PASSWORDS_ENABLED && (
    <SegmentedControl
      label="Sign in with"
      options={METHODS}
      value={method}
      onValueChange={(value) => switchMethod(value as Method)}
      className={styles.methods}
    />
  );

  /** A form's submit, loading while `pending` runs. A held limit refuses it until it ends. */
  const submit = (label: string, pending: Busy) => (
    <Button
      type="submit"
      className={styles.wide}
      loading={busy === pending}
      aria-disabled={(pending !== "verify" && held) || undefined}
    >
      {label}
    </Button>
  );

  const heading = (
    <AnimatePresence mode="wait" initial={false} custom={custom}>
      {step !== "welcome" && (
        <motion.div
          key={sent ? "code-heading" : reset ? "reset-heading" : `${mode}-heading`}
          className={styles.heading}
          custom={custom}
          variants={stepMotion}
          initial="enter"
          animate="center"
          exit="exit"
        >
          {sent ? (
            <>
              <h1>Check your inbox</h1>
              <p>
                Enter the {CODE_LENGTH} digit code we sent to{" "}
                <span className={styles.address} data-sensitive="">
                  {sent.email}
                </span>
                {reset ? ", then choose a new password." : "."}
              </p>
            </>
          ) : (
            <>
              <h1>{reset ? RESET_HEADING : HEADINGS[mode]}</h1>
              <p>{LEDES[form]}</p>
            </>
          )}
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

          {step === "code" && (
            <form
              className={styles.form}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                verify(code);
              }}
            >
              <BackLink onClick={editDetails}>
                {signingUp ? "Edit your details" : "Use another email"}
              </BackLink>
              {codeEntry(verify)}
              {submit(signingUp ? "Create account" : "Sign in", "verify")}
            </form>
          )}

          {step === "reset-form" && (
            <form
              className={styles.form}
              noValidate
              onSubmit={submitDetails}
              aria-busy={busy === "send"}
            >
              <BackLink onClick={() => switchReset(false)}>Back to sign in</BackLink>
              {emailInput}
              {submit("Email me a code", "send")}
            </form>
          )}

          {step === "reset-code" && (
            <form
              className={styles.form}
              noValidate
              onSubmit={submitReset}
              aria-busy={busy === "verify"}
            >
              <BackLink onClick={editDetails}>Use another email</BackLink>
              {/* A whole code moves on to the new password rather than sending anything. */}
              {codeEntry(() => focus("password"))}
              <NewPassword
                label="New password"
                name="password"
                value={password}
                readOnly={busy === "verify"}
                {...errorOf("password")}
                onValueChange={edit("password", setPassword)}
              />
              {submit("Reset password", "verify")}
            </form>
          )}

          {step === "sign-in-form" && (
            <form
              className={styles.form}
              noValidate
              onSubmit={submitDetails}
              aria-busy={busy === "send"}
            >
              {methodSwitch}
              {emailInput}
              {submit("Email me a code", "send")}
            </form>
          )}

          {step === "sign-in-password" && (
            <form
              className={styles.form}
              noValidate
              onSubmit={submitPassword}
              aria-busy={busy === "password"}
            >
              {methodSwitch}
              <Input
                label="Username or email"
                name={LOGIN_INPUT}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={login}
                readOnly={busy === "password"}
                {...errorOf("login")}
                onChange={(event) => edit("login", setLogin)(event.target.value)}
              />
              <div className={styles.passwordRow}>
                <PasswordField
                  label="Password"
                  name="password"
                  autoComplete="current-password"
                  value={password}
                  readOnly={busy === "password"}
                  {...errorOf("password")}
                  onChange={(event) => edit("password", setPassword)(event.target.value)}
                />
                <button
                  type="button"
                  className={`${styles.inline} ${styles.forgot}`}
                  onClick={() => switchReset(true)}
                >
                  Forgot password?
                </button>
              </div>
              {submit("Sign in", "password")}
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
                {...errorOf("username")}
                onChange={(event) => edit("username", setUsername)(event.target.value)}
              />
              {emailInput}
              <NewPassword
                label="Password"
                name="password"
                value={password}
                readOnly={busy === "send"}
                {...errorOf("password")}
                onValueChange={edit("password", setPassword)}
              />
              {submit("Continue", "send")}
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
              href={loginHref(next, { mode: signingUp ? "sign-in" : "sign-up" })}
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

/** Goes back a step, keeping what was typed. */
function BackLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={styles.back} onClick={onClick}>
      <Icon icon={ArrowLeft01Icon} size={14} />
      {children}
    </button>
  );
}
