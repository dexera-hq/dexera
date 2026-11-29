"use client";

import { API_LIMITS } from "@dexera/api-client";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type FormEvent, type Ref, useId } from "react";
import { Button } from "../../button/button";
import { Input } from "../../input/input";
import { motionTokens } from "../../lib/motion-tokens";
import { PasswordField } from "../../password-field/password-field";
import styles from "./signup-form.module.css";

/** Dexera: username replaces full name. The enclosing flow owns verification and success. */
export interface SignupDetails {
  username: string;
  email: string;
  password: string;
}
type Field = keyof SignupDetails;

/**
 * Dexera: controlled content for LoginCentered's shared card. Details survive a return from
 * verification. Unsupported providers, product updates, placeholder legal links and simulated
 * success are removed. Errors and refs come from the existing authentication flow.
 */
export interface SignupFormProps {
  value: SignupDetails;
  onChange: (field: Field, value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onEmailBlur: () => void;
  errors: Partial<Record<Field, string | undefined>>;
  inputRefs: Record<Field, Ref<HTMLInputElement>>;
  submitting: boolean;
  /** Dexera: shows the password field and its strength meter. */
  askPassword: boolean;
}

/** An advisory strength meter, never an additional password acceptance rule. */
function passwordScore(password: string) {
  if (!password) return 0;
  const length = [...password].length;
  if (length < API_LIMITS.password_min_chars) return 1;
  return [
    length >= API_LIMITS.password_min_chars,
    length >= 12,
    /[a-z]/.test(password) && /[A-Z]/.test(password),
    /\d|[^\w\s]/.test(password),
  ].filter(Boolean).length;
}
const strengthLabel = ["", "Weak", "Fair", "Good", "Strong"];

export function SignupForm({
  value,
  onChange,
  onSubmit,
  onEmailBlur,
  errors,
  inputRefs,
  submitting,
  askPassword,
}: SignupFormProps) {
  const reduce = !!useReducedMotion();
  const feedbackId = useId();
  const score = passwordScore(value.password);
  const feedback = errors.password
    ? { key: "error", text: errors.password }
    : value.password
      ? { key: `strength-${score}`, text: `${strengthLabel[Math.max(score, 1)]} password` }
      : { key: "hint", text: `Use ${API_LIMITS.password_min_chars} or more characters.` };

  return (
    <div className={styles.step}>
      <div className={styles.heading}>
        <h1>Create your account</h1>
        <p>Choose your details. We will email a code to confirm your address.</p>
      </div>
      <form onSubmit={onSubmit} noValidate className={styles.form} aria-busy={submitting}>
        <Input
          ref={inputRefs.username}
          label="Username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Your username"
          value={value.username}
          onChange={(event) => onChange("username", event.target.value)}
          error={errors.username}
          readOnly={submitting}
        />
        <Input
          ref={inputRefs.email}
          label="Email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="name@example.com"
          value={value.email}
          onChange={(event) => onChange("email", event.target.value)}
          onBlur={onEmailBlur}
          error={errors.email}
          readOnly={submitting}
        />
        {askPassword && (
          <div className={styles.passwordGroup}>
            <PasswordField
              ref={inputRefs.password}
              label="Password"
              name="new-password"
              autoComplete="new-password"
              value={value.password}
              onChange={(event) => onChange("password", event.target.value)}
              aria-invalid={errors.password ? true : undefined}
              aria-describedby={feedbackId}
              readOnly={submitting}
            />
            <div className={styles.feedback}>
              <span
                id={feedbackId}
                className={styles.feedbackText}
                data-error={errors.password ? true : undefined}
                role={errors.password ? "alert" : undefined}
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={feedback.key}
                    initial={{ opacity: 0, y: reduce ? 0 : 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, transition: { duration: 0 } }}
                    transition={{ duration: reduce ? 0 : motionTokens.duration.fast }}
                  >
                    {feedback.text}
                  </motion.span>
                </AnimatePresence>
              </span>
              <span className={styles.meter} data-level={score} aria-hidden="true">
                {[1, 2, 3, 4].map((bar) => (
                  <span key={bar} data-on={bar <= score || undefined} />
                ))}
              </span>
            </div>
          </div>
        )}
        <Button className={styles.wide} type="submit" loading={submitting}>
          Create account
        </Button>
      </form>
    </div>
  );
}

export default SignupForm;
