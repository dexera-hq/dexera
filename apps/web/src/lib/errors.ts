import { m } from "./i18n";

const ERROR_MESSAGES = new Map<string, () => string>([
  ["invalid_email", m.error_invalid_email],
  ["rate_limited", m.error_rate_limited],
  ["turnstile_failed", m.error_turnstile_failed],
  ["request_failed", m.error_request_failed],
  ["not_found", m.error_not_found],
  ["unauthorized", m.error_unauthorized],
  ["forbidden", m.error_forbidden],
  ["invalid_invitation", m.error_invalid_invitation],
  ["invitation_not_found", m.error_invitation_not_found],
  ["waitlist_entry_not_found", m.error_waitlist_not_found],
  ["invalid_access_status", m.error_invalid_access_status],
  ["user_not_found", m.error_user_not_found],
  ["admin_access_immutable", m.error_admin_access],
  ["INVALID_EMAIL_OR_PASSWORD", m.error_invalid_credentials],
  ["INVALID_PASSWORD", m.error_invalid_credentials],
  ["EMAIL_NOT_VERIFIED", m.error_email_not_verified],
  ["USER_ALREADY_EXISTS", m.error_user_exists],
  ["REGISTRATION_REQUIRES_INVITATION", m.error_registration_invitation],
  ["Registration requires an invitation.", m.error_registration_invitation],
]);

export function humanizeError(cause: unknown) {
  const code = cause instanceof Error ? cause.message : "request_failed";
  return (ERROR_MESSAGES.get(code) ?? m.error_request_failed)();
}

export function humanizeAuthError(
  error: { code?: string | undefined; message?: string | undefined } | null | undefined,
  fallback: () => string = m.error_request_failed,
) {
  if (!error) return fallback();
  const message = error.code ?? error.message ?? "request_failed";
  return (ERROR_MESSAGES.get(message) ?? fallback)();
}
