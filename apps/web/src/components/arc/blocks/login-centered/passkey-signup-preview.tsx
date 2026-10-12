"use client";

import { FingerprintPatternIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { usernameProblem } from "@/lib/credentials";
import { emailProblem } from "@/lib/email";
import { Button } from "../../button/button";
import { Input } from "../../input/input";
import { OtpInput } from "../../otp-input/otp-input";
import styles from "./login-centered.module.css";
import { type StepCustom, stepMotion } from "./login-motion";

export type PasskeySignupStep = "username" | "email" | "code" | "create" | "complete";
type Phase = "idle" | "sending" | "checking" | "creating";
const PREVIEW_CODE = "482913";
const RESEND_SECONDS = 30;
const headings: Record<PasskeySignupStep, string> = {
  username: "Choose your username",
  email: "Add your email",
  code: "Verify your email",
  create: "Create your passkey",
  complete: "Preview complete",
};

/**
 * A deliberately isolated UI preview. It has no authentication callbacks, network requests,
 * credential API or persistence. Completion never reaches LoginCentered's signed-in state.
 */
export function PasskeySignupPreview({
  step,
  custom,
  productName,
  onStepChange,
  onExit,
  onReturnToSignIn,
}: {
  step: PasskeySignupStep;
  custom: StepCustom;
  productName: string;
  onStepChange: (next: PasskeySignupStep, direction: number) => void;
  onExit: () => void;
  onReturnToSignIn: () => void;
}) {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [attempted, setAttempted] = useState(false);
  const [codeError, setCodeError] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState("");
  const usernameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const completeRef = useRef<HTMLHeadingElement>(null);
  const busy = phase !== "idle";

  useEffect(() => {
    if (step === "username") usernameRef.current?.focus();
    if (step === "email") emailRef.current?.focus();
    if (step === "code") codeRef.current?.querySelector("input")?.focus();
    if (step === "create") createRef.current?.focus();
    if (step === "complete") completeRef.current?.focus();
  }, [step]);

  useEffect(() => {
    if (step !== "code" || resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [step, resendIn]);

  // These delays expose pending/cancel states in the preview. Leaving it cancels all work.
  useEffect(() => {
    if (phase === "idle") return;
    const timer = window.setTimeout(
      () => {
        setPhase("idle");
        if (phase === "sending") {
          setCode("");
          setCodeError("");
          setResendIn(RESEND_SECONDS);
          setAttempted(false);
          onStepChange("code", 1);
          setStatus(`Preview code ready. Use ${PREVIEW_CODE}. No email was sent.`);
          codeRef.current?.querySelector("input")?.focus();
        } else if (phase === "checking") {
          if (code === PREVIEW_CODE) {
            onStepChange("create", 1);
            setStatus("Email verification preview complete. Create your passkey next.");
          } else {
            setCode("");
            setCodeError(`That code didn't match. Use the preview code ${PREVIEW_CODE}.`);
            codeRef.current?.querySelector("input")?.focus();
          }
        } else {
          onStepChange("complete", 1);
          setStatus("Preview complete. No account or passkey was created.");
        }
      },
      phase === "creating" ? 1600 : 600,
    );
    return () => window.clearTimeout(timer);
  }, [phase, code, onStepChange]);

  function go(next: PasskeySignupStep, direction: number) {
    setPhase("idle");
    setAttempted(false);
    setCodeError("");
    setNotice("");
    if (next === "code" || next === "email") setCode("");
    onStepChange(next, direction);
    setStatus(headings[next]);
  }

  function sendCode() {
    if (busy) return;
    setAttempted(true);
    if (emailProblem(email)) {
      emailRef.current?.focus();
      return;
    }
    setEmail(email.trim().toLowerCase());
    setCodeError("");
    setPhase("sending");
    setStatus("Preparing the preview code. No email will be sent.");
  }

  function verify(value: string) {
    if (busy) return;
    if (value.length !== 6) {
      setCodeError("Enter all 6 digits.");
      codeRef.current?.querySelector("input")?.focus();
      return;
    }
    setCodeError("");
    setPhase("checking");
    setStatus("Checking the preview code");
  }

  return (
    <>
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
          <div className={styles.heading}>
            <h1
              ref={step === "complete" ? completeRef : undefined}
              tabIndex={step === "complete" ? -1 : undefined}
            >
              {headings[step]}
            </h1>
            {step === "username" && <p>This is how you will appear on {productName}.</p>}
            {step === "email" && <p>Use an address you can access to recover your account.</p>}
            {step === "code" && (
              <p>
                Enter the 6 digit code for <span className={styles.address}>{email}</span>.{" "}
                <button
                  type="button"
                  className={styles.inlineButton}
                  onClick={() => go("email", -1)}
                >
                  Change email
                </button>
              </p>
            )}
            {step === "create" && (
              <p>Sign in with your fingerprint, face or device PIN. No password needed.</p>
            )}
            {step === "complete" && (
              <p>
                You have reached the end of the sign-up preview. No account or passkey was created.
              </p>
            )}
          </div>

          {step === "username" && (
            <>
              <form
                className={styles.form}
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  setAttempted(true);
                  if (usernameProblem(username)) {
                    usernameRef.current?.focus();
                    return;
                  }
                  setUsername(username.trim());
                  go("email", 1);
                }}
              >
                <Input
                  ref={usernameRef}
                  label="Username"
                  name="username"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={username}
                  error={attempted ? usernameProblem(username) : undefined}
                  onChange={(event) => setUsername(event.target.value)}
                />
                <Button type="submit" className={styles.wide}>
                  Continue
                </Button>
              </form>
              <button type="button" className={styles.textButton} onClick={onExit}>
                Other sign-up options
              </button>
            </>
          )}

          {step === "email" && (
            <>
              <form
                className={styles.form}
                noValidate
                aria-busy={busy}
                onSubmit={(event) => {
                  event.preventDefault();
                  sendCode();
                }}
              >
                <Input
                  ref={emailRef}
                  label="Email"
                  type="email"
                  name="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="name@example.com"
                  value={email}
                  readOnly={busy}
                  error={attempted ? emailProblem(email) : undefined}
                  onChange={(event) => setEmail(event.target.value)}
                />
                <Button type="submit" className={styles.wide} loading={busy}>
                  Send code
                </Button>
              </form>
              <button
                type="button"
                className={styles.textButton}
                onClick={() => go("username", -1)}
              >
                Back
              </button>
            </>
          )}

          {step === "code" && (
            <>
              <form
                className={styles.form}
                noValidate
                aria-busy={busy}
                onSubmit={(event) => {
                  event.preventDefault();
                  verify(code);
                }}
              >
                <div ref={codeRef}>
                  <OtpInput
                    label="Verification code"
                    description={`Preview code: ${PREVIEW_CODE}. No email is sent.`}
                    value={code}
                    error={codeError}
                    onChange={(value) => {
                      if (busy) return;
                      setCode(value);
                      setCodeError("");
                      if (value.length === 6) verify(value);
                    }}
                  />
                </div>
                <Button
                  type="submit"
                  className={styles.wide}
                  loading={phase === "checking"}
                  aria-disabled={busy || undefined}
                >
                  Verify email
                </Button>
              </form>
              <button
                type="button"
                className={`${styles.textButton} ${styles.previewResend}`}
                aria-disabled={resendIn > 0 || busy || undefined}
                onClick={() => {
                  if (resendIn > 0 || busy) return;
                  sendCode();
                }}
              >
                {phase === "sending"
                  ? "Preparing code"
                  : resendIn > 0
                    ? `Resend code in ${resendIn}s`
                    : "Resend code"}
              </button>
            </>
          )}

          {step === "create" && (
            <>
              <dl className={`${styles.details} ${styles.previewDetails}`}>
                <div>
                  <dt>Username</dt>
                  <dd>{username}</dd>
                </div>
                <div>
                  <dt>Email</dt>
                  <dd>{email}</dd>
                </div>
              </dl>
              <div className={styles.actions}>
                <Button
                  ref={createRef}
                  type="button"
                  className={styles.wide}
                  loading={phase === "creating"}
                  onClick={() => {
                    if (busy) return;
                    setNotice("");
                    setPhase("creating");
                    setStatus("Previewing passkey creation");
                  }}
                >
                  <HugeiconsIcon
                    icon={FingerprintPatternIcon}
                    size={16}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  {phase === "creating" ? "Creating passkey" : "Create passkey"}
                </Button>
              </div>
              {notice && (
                <p className={styles.methodError} role="status">
                  {notice}
                </p>
              )}
              <button
                type="button"
                className={styles.textButton}
                onClick={() => {
                  if (phase === "creating") {
                    setPhase("idle");
                    setNotice("Passkey creation canceled. You can try again.");
                    createRef.current?.focus();
                  } else go("code", -1);
                }}
              >
                {phase === "creating" ? "Cancel" : "Back"}
              </button>
            </>
          )}

          {step === "complete" ? (
            <Button type="button" className={styles.wide} onClick={onReturnToSignIn}>
              Back to sign in
            </Button>
          ) : (
            <p className={styles.previewNote}>Interactive preview. Nothing is sent or saved.</p>
          )}
        </motion.div>
      </AnimatePresence>
      <p className={styles.srOnly} role="status" aria-live="polite">
        {status}
      </p>
    </>
  );
}
