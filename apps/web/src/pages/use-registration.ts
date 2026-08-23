import { INVITATION_TOKEN_HEADER } from "@dexera/contracts";
import { type FormEvent, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { humanizeAuthError } from "@/lib/errors";
import { getLocale, localizeHref, m } from "@/lib/i18n";

import { EMPTY_REGISTRATION_ERRORS, validateRegistration } from "./registration-validation";
import { useRegistrationRequests } from "./use-registration-requests";
import { useRegistrationState } from "./use-registration-state";

export function useRegistration() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const invitationToken = searchParams.get("invite") ?? "";
  const requests = useRegistrationRequests(invitationToken);
  const form = useRegistrationState(searchParams);
  const { setEmailFromInvitation } = form;

  useEffect(() => {
    if (requests.invitationEmail) setEmailFromInvitation(requests.invitationEmail);
  }, [requests.invitationEmail, setEmailFromInvitation]);

  async function startGoogleRegistration() {
    if (!form.terms) {
      form.setErrors((current) => ({ ...current, terms: m.auth_accept_terms() }));
      form.setGoogleState("error");
      return;
    }

    form.setGoogleState("loading");
    form.setMessage("");
    const origin = window.location.origin;
    const errorURL = new URL(localizeHref("/register"), origin);
    if (invitationToken) errorURL.searchParams.set("invite", invitationToken);
    try {
      const result = await requests.startGoogle({
        provider: "google",
        requestSignUp: true,
        callbackURL: new URL(localizeHref("/"), origin).href,
        errorCallbackURL: errorURL.href,
        additionalData: { locale: getLocale(), ...(invitationToken ? { invitationToken } : {}) },
      });
      if (!result.error) return;
      form.setGoogleState("error");
      form.setMessage(result.error.message ?? m.error_google_continue());
    } catch {
      form.setGoogleState("error");
      form.setMessage(m.error_google_continue());
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const nextErrors = validateRegistration(form);
    form.setErrors(nextErrors);
    form.setMessage(form.turnstileToken ? "" : m.error_security_required());
    if (Object.values(nextErrors).some(Boolean) || !form.turnstileToken) {
      form.setState("error");
      return;
    }

    form.setState("loading");
    form.setMessage("");
    const result = await requests.signUp({
      input: {
        name: form.name.trim(),
        email: form.email,
        password: form.password,
        callbackURL: new URL(localizeHref("/verify-email"), window.location.origin).href,
        locale: getLocale(),
      },
      options: {
        headers: {
          [INVITATION_TOKEN_HEADER]: invitationToken,
          "x-turnstile-token": form.turnstileToken,
        },
      },
    });
    if (result.error) {
      form.setState("error");
      const error = humanizeAuthError(result.error);
      if (/password/i.test(error))
        form.setErrors({ ...EMPTY_REGISTRATION_ERRORS, password: error });
      else if (/email|user already exists/i.test(error))
        form.setErrors({ ...EMPTY_REGISTRATION_ERRORS, email: error });
      else form.setMessage(error);
      return;
    }

    if (requests.invitation?.valid) {
      const signInResult = await requests.signIn({
        email: form.email,
        password: form.password,
        callbackURL: new URL(localizeHref("/verify-email"), window.location.origin).href,
      });
      if (signInResult.error) {
        form.setState("error");
        form.setMessage(humanizeAuthError(signInResult.error, m.register_sign_in_message));
        return;
      }
      await requests.completeRegistration(true);
      form.setState("success");
      navigate("/", { replace: true });
    } else {
      await requests.completeRegistration(false);
      form.setState("success");
      form.setMessage(m.register_verify_message());
    }
  }

  return {
    ...form.controller,
    invitation: requests.invitation,
    invalidInvitation: Boolean(
      invitationToken && requests.invitation && !requests.invitation.valid,
    ),
    startGoogleRegistration,
    submit,
  };
}

export type RegistrationController = ReturnType<typeof useRegistration>;
