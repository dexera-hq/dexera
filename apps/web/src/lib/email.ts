/**
 * Browser-side check that an address looks complete before anything is submitted. The API
 * applies the authoritative rules; this only catches typos early. Used by every email field.
 */
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** A message for an address that cannot be right yet, or undefined when it may be valid. */
export function emailProblem(value: string): string | undefined {
  const email = value.trim();
  if (!email) return "Enter your email address.";
  return LOOKS_LIKE_EMAIL.test(email) ? undefined : "Enter a full address, like name@example.com.";
}
