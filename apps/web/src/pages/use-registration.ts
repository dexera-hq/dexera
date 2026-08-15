import { type FormEvent, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import type { ButtonState } from "@/components/motion/button";
import { useAccess } from "@/lib/access-context";
import { apiFetch } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { isValidEmail } from "@/lib/forms";
import { getOAuthError } from "@/lib/oauth-errors";

type Invitation = {
  valid: boolean;
  email?: string;
  role?: "member" | "tester";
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
        terms: "Accept the terms to create your account.",
      }));
      setGoogleState("error");
      return;
    }

    setGoogleState("loading");
    setMessage("");
    const origin = window.location.origin;
    const errorURL = new URL("/register", origin);
    if (invitationToken) errorURL.searchParams.set("invite", invitationToken);
    try {
      const result = await authClient.signIn.social({
        provider: "google",
        requestSignUp: true,
        callbackURL: `${origin}/`,
        errorCallbackURL: errorURL.href,
        ...(invitationToken ? { additionalData: { invitationToken } } : {}),
      });
      if (!result.error) return;
      setGoogleState("error");
      setMessage(result.error.message ?? "Unable to continue with Google.");
    } catch {
      setGoogleState("error");
      setMessage("Unable to continue with Google. Please try again.");
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const nextErrors: RegistrationErrors = { ...EMPTY_ERRORS };
    if (!name.trim()) nextErrors.name = "Enter your full name.";
    if (!isValidEmail(email)) nextErrors.email = "Enter a valid email address.";
    if (password.length < 8) nextErrors.password = "Use at least eight characters.";
    if (!terms) nextErrors.terms = "Accept the terms to create your account.";
    setErrors(nextErrors);
    setMessage(turnstileToken ? "" : "Complete the security check.");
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
        callbackURL: `${window.location.origin}/verify-email`,
      },
      {
        headers: {
          "x-dexera-invite": invitationToken,
          "x-turnstile-token": turnstileToken,
        },
      },
    );
    if (result.error) {
      setState("error");
      const error = result.error.message ?? "Unable to create your account.";
      if (/password/i.test(error)) setErrors({ ...EMPTY_ERRORS, password: error });
      else if (/email|user already exists/i.test(error))
        setErrors({ ...EMPTY_ERRORS, email: error });
      else setMessage(error);
      return;
    }

    if (invitation?.valid) {
      const signInResult = await authClient.signIn.email({ email, password });
      if (signInResult.error) {
        setState("error");
        setMessage(signInResult.error.message ?? "Sign in to continue to your workspace.");
        return;
      }
      await refresh();
      setState("success");
      navigate("/", { replace: true });
    } else {
      setState("success");
      setMessage("Check your inbox to verify your email and finish registration.");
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
