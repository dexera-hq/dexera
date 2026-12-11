"use client";

import { API_LIMITS } from "@dexera/api-client";
import { forwardRef } from "react";
import {
  countCodePoints,
  createPasswordRules,
  PasswordStrength,
  type PasswordStrengthProps,
} from "@/components/arc/password-strength/password-strength";

/**
 * The checks a new password shows as it is typed. Only the length is a rule the API enforces
 * (with the maximum and no control characters, which `passwordProblem` words on submit); the
 * others make it stronger. Characters are counted as the API counts them, by code point.
 */
export const PASSWORD_CHECKS = createPasswordRules({
  minLength: API_LIMITS.password_min_chars,
  labels: { number: "A number", symbol: "A symbol" },
  countCharacters: countCodePoints,
});

/**
 * A new password, for sign up and the password settings: Arc's strength meter, checks that tick
 * off while typing, and a reveal toggle. Strength is advisory, never a reason to refuse.
 */
export const NewPassword = forwardRef<
  HTMLInputElement,
  Omit<PasswordStrengthProps, "rules" | "shortLength" | "countCharacters" | "messages">
>(function NewPassword(props, ref) {
  return (
    <PasswordStrength
      ref={ref}
      autoComplete="new-password"
      {...props}
      rules={PASSWORD_CHECKS}
      shortLength={API_LIMITS.password_min_chars}
      countCharacters={countCodePoints}
      messages={{ rulesLabel: "Password checks" }}
    />
  );
});
