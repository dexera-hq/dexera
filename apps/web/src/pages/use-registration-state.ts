import { useState } from "react";

import type { ButtonState } from "@/components/stateful-button";
import { getOAuthError } from "@/lib/oauth-errors";

import { EMPTY_REGISTRATION_ERRORS, type RegistrationErrors } from "./registration-validation";

export function useRegistrationState(searchParams: URLSearchParams) {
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
  const [errors, setErrors] = useState<RegistrationErrors>(EMPTY_REGISTRATION_ERRORS);

  function clearError(field: keyof RegistrationErrors) {
    setErrors((current) => ({ ...current, [field]: "" }));
    setMessage("");
    if (state === "error") setState("idle");
    if (googleState === "error") setGoogleState("idle");
  }

  return {
    email,
    name,
    password,
    terms,
    turnstileToken,
    setEmailFromInvitation: setEmailValue,
    setErrors,
    setGoogleState,
    setMessage,
    setState,
    controller: {
      completeTurnstile(token: string) {
        setTurnstileToken(token);
        setMessage("");
        if (state === "error") setState("idle");
      },
      email,
      errors,
      googleState,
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
      terms,
      togglePassword() {
        setShowPassword((current) => !current);
      },
    },
  };
}
