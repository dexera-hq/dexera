import { type FormEvent, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import type { ButtonState } from "@/components/stateful-button";
import { useAccess } from "@/lib/access-context";
import { apiFetch } from "@/lib/api";
import { authClient, authClientWithoutRedirect } from "@/lib/auth-client";
import { humanizeAuthError } from "@/lib/errors";
import { isValidEmail } from "@/lib/forms";
import { getLocale, localizeHref, m } from "@/lib/i18n";
import { getOAuthError } from "@/lib/oauth-errors";

type Invitation = {
  valid: boolean;
  email?: string;
  role?: "member" | "tester";
  locale?: "en" | "fr";
  expiresAt?: string;
};

type RegistrationErrors = {
  name: string;
  email: string;
  password: string;
  terms: string;
};

const EMPTY_ERRORS: RegistrationErrors = { name: "", email: "", password: "", terms: "" };

export function useRegistration() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const invitationToken = searchParams.get("invite") ?? "";
  const { refresh } = useAccess();
  const [invitation, setInvitation] = useState<Invitation | null>(
    invitationToken ? null : { valid: false },
  );
  const [name, setNameValue] = useState("");
  const [email, setEmailValue] = useState("");
  const [password, setPasswordValue] = useState("");
  const [terms, setTermsValue] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [state, setState] = useState<ButtonState>("idle");
  const [googleState, setGoogleState] = useState<ButtonState>(() =>
    getOAuthError(searchParams, "register") ? "error" : "idle",
  );
  const [message, setMessage] = useState(() => getOAuthError(searchParams, "register"));
  const [errors, setErrors] = useState<RegistrationErrors>(EMPTY_ERRORS);

  useEffect(() => {
    if (!invitationToken) return;
    void apiFetch<Invitation>(`/invitations/inspect?token=${encodeURIComponent(invitationToken)}`)
      .then((result) => {
        setInvitation(result);
        if (result.email) setEmailValue(result.email);
      })
      .catch(() => setInvitation({ valid: false }));
  }, [invitationToken]);

  function clearError(field: keyof RegistrationErrors) {
    setErrors((current) => ({ ...current, [field]: "" }));
    setMessage("");
    if (state === "error") setState("idle");
    if (googleState === "error") setGoogleState("idle");
  }

  async function startGoogleRegistration() {
    if (!terms) {
      setErrors((current) => ({
        ...current,
        terms: m.auth_accept_terms(),
      }));
      setGoogleState("error");
      return;
    }

    setGoogleState("loading");
    setMessage("");
    const origin = window.location.origin;
    const errorURL = new URL(localizeHref("/register"), origin);
    if (invitationToken) errorURL.searchParams.set("invite", invitationToken);
    try {
      const result = await authClient.signIn.social({
        provider: "google",
        requestSignUp: true,
        callbackURL: new URL(localizeHref("/"), origin).href,
        errorCallbackURL: errorURL.href,
        additionalData: { locale: getLocale(), ...(invitationToken ? { invitationToken } : {}) },
      });
      if (!result.error) return;
      setGoogleState("error");
      setMessage(result.error.message ?? m.error_google_continue());
    } catch {
      setGoogleState("error");
      setMessage(m.error_google_continue());
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const nextErrors: RegistrationErrors = { ...EMPTY_ERRORS };
    if (!name.trim()) nextErrors.name = m.auth_invalid_name();
    if (!isValidEmail(email)) nextErrors.email = m.error_invalid_email();
    if (password.length < 8) nextErrors.password = m.auth_invalid_password();
    if (!terms) nextErrors.terms = m.auth_accept_terms();
    setErrors(nextErrors);
    setMessage(turnstileToken ? "" : m.error_security_required());
    if (Object.values(nextErrors).some(Boolean) || !turnstileToken) {
      setState("error");
      return;
    }

    setState("loading");
    setMessage("");
    const result = await authClient.signUp.email(
      {
        name: name.trim(),
        email,
        password,
        callbackURL: new URL(localizeHref("/verify-email"), window.location.origin).href,
        locale: getLocale(),
      } as never,
      {
        headers: {
          "x-dexera-invite": invitationToken,
          "x-turnstile-token": turnstileToken,
        },
      },
    );
    if (result.error) {
      setState("error");
      const error = humanizeAuthError(result.error);
      if (/password/i.test(error)) setErrors({ ...EMPTY_ERRORS, password: error });
      else if (/email|user already exists/i.test(error))
        setErrors({ ...EMPTY_ERRORS, email: error });
      else setMessage(error);
      return;
    }

    if (invitation?.valid) {
      const signInResult = await authClientWithoutRedirect.signIn.email({
        email,
        password,
        callbackURL: new URL(localizeHref("/verify-email"), window.location.origin).href,
      });
      if (signInResult.error) {
        setState("error");
        setMessage(humanizeAuthError(signInResult.error, m.register_sign_in_message));
        return;
      }
      await refresh();
      setState("success");
      navigate("/", { replace: true });
    } else {
      setState("success");
      setMessage(m.register_verify_message());
    }
  }

  return {
    completeTurnstile(token: string) {
      setTurnstileToken(token);
      setMessage("");
      if (state === "error") setState("idle");
    },
    email,
    errors,
    googleState,
    invitation,
    invalidInvitation: Boolean(invitationToken && invitation && !invitation.valid),
    message,
    name,
    password,
    setEmail(value: string) {
      setEmailValue(value);
      clearError("email");
    },
    setName(value: string) {
      setNameValue(value);
      clearError("name");
    },
    setPassword(value: string) {
      setPasswordValue(value);
      clearError("password");
    },
    setTerms(value: boolean) {
      setTermsValue(value);
      clearError("terms");
    },
    showPassword,
    state,
    startGoogleRegistration,
    submit,
    terms,
    togglePassword() {
      setShowPassword((current) => !current);
    },
  };
}

export type RegistrationController = ReturnType<typeof useRegistration>;
