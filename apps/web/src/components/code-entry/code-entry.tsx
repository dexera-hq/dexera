"use client";

import {
  AnimatePresence,
  motion,
  type Transition,
  useReducedMotion,
  type Variants,
} from "motion/react";
import { useEffect, useState } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { OtpInput } from "@/components/arc/otp-input/otp-input";
import styles from "./code-entry.module.css";

/** Digits in an emailed code, as the API sends them. */
export const CODE_LENGTH = 6;

/** True once a code has all its digits. */
export const isWholeCode = (code: string) => new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code);

/** "10 minutes" for 600 seconds. */
function minutes(seconds: number) {
  const count = Math.max(1, Math.ceil(seconds / 60));
  return `${count} minute${count === 1 ? "" : "s"}`;
}

/** Seconds left until `until` (epoch ms), renewed until it passes. Shown only after an action. */
function useSecondsLeft(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    setNow(Date.now());
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}

/** Seconds roll down while the wait runs, and back up when a new code restarts it. */
const roll: Variants = {
  enter: (direction: number) => ({ opacity: 0, y: `${-0.7 * direction}em` }),
  center: { opacity: 1, y: 0 },
  exit: (direction: number) => ({ opacity: 0, y: `${0.7 * direction}em` }),
};

function RollingTime({ seconds }: { seconds: number }) {
  const reduce = !!useReducedMotion();
  const [shown, setShown] = useState({ seconds, direction: 1 });
  if (shown.seconds !== seconds) setShown({ seconds, direction: seconds < shown.seconds ? 1 : -1 });
  const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const transition: Transition = reduce
    ? { duration: 0 }
    : { y: motionTokens.spring.snappy, opacity: { duration: motionTokens.duration.fast } };
  return (
    <span className={styles.time} aria-hidden="true">
      {text.split("").map((character, index) => (
        // Columns keep their place, so only the digit that changes turns.
        <span key={index} className={styles.timeColumn}>
          <AnimatePresence initial={false} mode="popLayout" custom={shown.direction}>
            <motion.span
              key={character}
              custom={shown.direction}
              variants={roll}
              initial="enter"
              animate="center"
              exit="exit"
              transition={transition}
            >
              {character}
            </motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  );
}

/**
 * A resend control whose ring drains while the wait between codes runs. It stays a button
 * throughout, so focus never jumps, and says when it works for assistive technology.
 */
function ResendButton({
  until,
  total,
  busy,
  disabled,
  onResend,
}: {
  until: number | null;
  total: number;
  busy: boolean;
  disabled: boolean;
  onResend: () => void;
}) {
  const left = useSecondsLeft(until);
  const waiting = left > 0;
  const progress = waiting && total > 0 ? left / total : 0;
  const blocked = waiting || busy || disabled;
  return (
    <button
      type="button"
      className={styles.resend}
      aria-disabled={blocked || undefined}
      aria-busy={busy || undefined}
      aria-label={waiting ? `Resend code, available in ${left} seconds` : "Resend code"}
      onClick={() => {
        if (!blocked) onResend();
      }}
    >
      <svg className={styles.ring} viewBox="0 0 20 20" aria-hidden="true">
        <circle className={styles.track} cx="10" cy="10" r="8" />
        <circle
          className={styles.drain}
          cx="10"
          cy="10"
          r="8"
          pathLength={1}
          style={{ strokeDashoffset: busy ? 0.75 : 1 - progress }}
          data-busy={busy || undefined}
        />
      </svg>
      <span className={styles.resendLabel}>
        {busy ? "Sending" : "Resend code"}
        {waiting && !busy && <RollingTime seconds={left} />}
      </span>
    </button>
  );
}

export interface CodeEntryProps {
  value: string;
  onChange: (code: string) => void;
  /** Called with the whole code once its last digit is typed or pasted. */
  onComplete?: (code: string) => void;
  error?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  label?: string;
  /** When another code may be sent (epoch ms), and how long that wait was in all. */
  resendAt: number | null;
  resendWaitSeconds: number;
  resending: boolean;
  onResend: () => void;
  /** How long the code lasts, from the API's answer. */
  expiresInSeconds?: number | undefined;
}

/**
 * An emailed code: six slots that take typing, paste and one-time-code autofill, how long the
 * code lasts, and a resend whose ring drains through the wait between codes. Sign in and the
 * password settings share it.
 */
export function CodeEntry({
  value,
  onChange,
  onComplete,
  error,
  disabled = false,
  autoFocus = true,
  label = "Verification code",
  resendAt,
  resendWaitSeconds,
  resending,
  onResend,
  expiresInSeconds,
}: CodeEntryProps) {
  return (
    <div className={styles.entry}>
      <OtpInput
        label={label}
        length={CODE_LENGTH}
        value={value}
        onChange={(code) => {
          onChange(code);
          if (isWholeCode(code)) onComplete?.(code);
        }}
        {...(error ? { error } : {})}
        {...(expiresInSeconds
          ? { description: `The code expires in ${minutes(expiresInSeconds)}.` }
          : {})}
        disabled={disabled}
        autoFocus={autoFocus}
      />
      <ResendButton
        until={resendAt}
        total={resendWaitSeconds}
        busy={resending}
        disabled={disabled}
        onResend={onResend}
      />
    </div>
  );
}
