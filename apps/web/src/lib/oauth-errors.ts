type OAuthAction = "register" | "sign-in";

const ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Google authentication was canceled.",
  account_not_linked: "This Google account cannot be linked to your Dexera account.",
  email_not_found: "Google did not provide an email address for this account.",
  REGISTRATION_REQUIRES_INVITATION: "Registration requires an invitation.",
  signup_disabled: "No Dexera account uses that Google email. Create an account first.",
  unable_to_link_account: "This Google account could not be linked. Sign in another way.",
};

export function getOAuthError(searchParams: URLSearchParams, action: OAuthAction) {
  const error = searchParams.get("error");
  if (!error) return "";

  const description = searchParams.get("error_description");
  if (error === "REGISTRATION_REQUIRES_INVITATION" && description) return description;
  if (error.toUpperCase() === "FORBIDDEN" && description) return description;
  if (error.toUpperCase() === "FORBIDDEN" && action === "register") {
    return "Registration requires an invitation.";
  }
  return ERROR_MESSAGES[error] ?? "Unable to continue with Google. Please try again.";
}
