type OAuthAction = "register" | "sign-in";

import { m } from "./i18n";

const ERROR_MESSAGES: Record<string, () => string> = {
  access_denied: m.error_google_canceled,
  account_not_linked: m.error_google_account_link,
  email_not_found: m.error_google_email,
  REGISTRATION_REQUIRES_INVITATION: m.error_registration_invitation,
  signup_disabled: m.error_google_signup,
  unable_to_link_account: m.error_google_link,
};

export function getOAuthError(searchParams: URLSearchParams, action: OAuthAction) {
  const error = searchParams.get("error");
  if (!error) return "";

  const description = searchParams.get("error_description");
  if (description && ERROR_MESSAGES[description]) return ERROR_MESSAGES[description]();
  if (error.toUpperCase() === "FORBIDDEN" && action === "register") {
    return m.error_registration_invitation();
  }
  return (ERROR_MESSAGES[error] ?? m.error_google_continue)();
}
