import { API_ERRORS, API_LIMITS, isUsername } from "@dexera/api-client";

/**
 * Browser-side checks for a new username and password, so mistakes show before a code is sent.
 * The API applies the same rules authoritatively (`Username`, `AccountPassword`).
 */
const CONTROL = /\p{Cc}/u;

/** What a username may be, in the API's words. */
export const USERNAME_RULE = API_ERRORS.invalid_username.error.message;

/** A message for a username that cannot be accepted, or undefined when it may be. */
export function usernameProblem(value: string): string | undefined {
  const name = value.trim();
  if (!name) return "Choose a username.";
  return isUsername(name) ? undefined : USERNAME_RULE;
}

/** A message for a new password that cannot be accepted, or undefined when it can. */
export function passwordProblem(value: string): string | undefined {
  if (!value) return "Choose a password.";
  // The API counts characters, not UTF-16 units.
  const length = [...value].length;
  const { password_min_chars: min, password_max_chars: max } = API_LIMITS;
  if (length < min) return `Use at least ${min} characters.`;
  if (length > max) return `Use at most ${max} characters.`;
  if (CONTROL.test(value)) return "Passwords can't contain line breaks or tabs.";
  return undefined;
}
