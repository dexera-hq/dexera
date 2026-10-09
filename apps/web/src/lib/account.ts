/** The name shown for an account: its email address up to the @. */
export function displayName(email: string): string {
  return email.split("@")[0] || email;
}
