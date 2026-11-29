import { goToLogin } from "@/lib/login";
import { failureMessage, isSignedOut } from "@/lib/web-client";

/** What to show for a failed change. A session that ended goes to sign in and returns here. */
export function settingsFailure(error: unknown): string {
  if (isSignedOut(error)) goToLogin();
  return failureMessage(error);
}
