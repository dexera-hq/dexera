import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import EyeIcon from "@hugeicons/core-free-icons/EyeIcon";
import EyeOffIcon from "@hugeicons/core-free-icons/EyeOffIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { AuthHeading, AuthShell, GoogleAuthButton } from "@/components/auth-shell";
import { StatefulButton, type ButtonState } from "@/components/beui/button";
import { Checkbox } from "@/components/beui/checkbox";
import { Input } from "@/components/beui/input";
import { FormField } from "@/components/form-field";
import { LiveMessage } from "@/components/live-message";
import { useApplicationApi } from "@/lib/application-api-service";
import { useAuthenticationServices } from "@/lib/authentication-service";
import { validateEmail } from "@/lib/contract-validation";
import { humanizeAuthError } from "@/lib/errors";
import { localizeHref, m } from "@/lib/i18n";
import { getOAuthError } from "@/lib/oauth-errors";
import { refreshAccessSession } from "@/lib/query-client";

type SignInErrors = {
  email: string;
  password: string;
};

export function SignInPage() {
  const navigate = useNavigate();
  const api = useApplicationApi();
  const authentication = useAuthenticationServices();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [state, setState] = useState<ButtonState>("idle");
  const [googleState, setGoogleState] = useState<ButtonState>(() =>
    getOAuthError(searchParams, "sign-in") ? "error" : "idle",
  );
  const [message, setMessage] = useState(() => getOAuthError(searchParams, "sign-in"));
  const [errors, setErrors] = useState<SignInErrors>({ email: "", password: "" });
  const googleMutation = useMutation({
    mutationFn: (input: Parameters<typeof authentication.signInSocial>[0]) =>
      authentication.signInSocial(input),
  });
  const signInMutation = useMutation({
    mutationFn: (input: Parameters<typeof authentication.signInEmail>[0]) =>
      authentication.signInEmail(input),
  });

  async function continueWithGoogle() {
    setGoogleState("loading");
    setMessage("");
    const origin = window.location.origin;
    try {
      const result = await googleMutation.mutateAsync({
        provider: "google",
        callbackURL: new URL(localizeHref("/"), origin).href,
        errorCallbackURL: new URL(localizeHref("/sign-in"), origin).href,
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
    const nextErrors: SignInErrors = { email: "", password: "" };
    nextErrors.email = validateEmail(email);
    if (!password) nextErrors.password = m.sign_in_password_required();
    if (Object.values(nextErrors).some(Boolean)) {
      setErrors(nextErrors);
      setState("error");
      return;
    }
    setState("loading");
    setErrors({ email: "", password: "" });
    const result = await signInMutation.mutateAsync({
      email,
      password,
      rememberMe,
      callbackURL: new URL(localizeHref("/verify-email"), window.location.origin).href,
    });
    if (result.error) {
      setState("error");
      setErrors({ email: "", password: humanizeAuthError(result.error) });
      return;
    }
    setState("success");
    await refreshAccessSession(queryClient, api);
    navigate("/", { replace: true });
  }

  return (
    <AuthShell
      statement={m.sign_in_statement()}
      caption={m.sign_in_caption()}
      prompt={m.sign_in_prompt()}
      promptLink={m.sign_in_create()}
      promptHref="/register"
    >
      <form onSubmit={submit} className="flex w-full max-w-[420px] flex-col gap-5" noValidate>
        <AuthHeading
          eyebrow={m.sign_in_eyebrow()}
          title={m.sign_in_title()}
          description={m.sign_in_description()}
        />
        <GoogleAuthButton state={googleState} onClick={() => void continueWithGoogle()} />
        <LiveMessage role="alert" className="text-destructive">
          {message}
        </LiveMessage>
        <FormField id="sign-in-email" label={m.auth_email()} error={errors.email}>
          <Input
            id="sign-in-email"
            type="email"
            autoComplete="email"
            placeholder={m.auth_email_placeholder()}
            value={email}
            onChange={(value) => {
              setEmail(value);
              setErrors((current) => ({ ...current, email: "" }));
              if (state === "error") setState("idle");
            }}
            aria-invalid={Boolean(errors.email) || undefined}
            aria-describedby={errors.email ? "sign-in-email-error" : undefined}
            required
          />
        </FormField>
        <FormField id="sign-in-password" label={m.auth_password()} error={errors.password}>
          <Input
            id="sign-in-password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            placeholder={m.auth_password_placeholder()}
            value={password}
            onChange={(value) => {
              setPassword(value);
              setErrors((current) => ({ ...current, password: "" }));
              if (state === "error") setState("idle");
            }}
            aria-invalid={Boolean(errors.password) || undefined}
            aria-describedby={errors.password ? "sign-in-password-error" : undefined}
            required
            rightIcon={
              <button
                type="button"
                onClick={() => setShowPassword((current) => !current)}
                aria-label={showPassword ? m.auth_hide_password() : m.auth_show_password()}
              >
                <HugeiconsIcon icon={showPassword ? EyeOffIcon : EyeIcon} />
              </button>
            }
          />
        </FormField>
        <div className="flex items-center justify-between text-[13px]">
          <div className="flex items-center gap-2">
            <Checkbox
              id="remember-me"
              checked={rememberMe}
              onCheckedChange={(checked) => setRememberMe(checked === true)}
            />
            <label htmlFor="remember-me" className="text-sm">
              {m.sign_in_remember()}
            </label>
          </div>
          <Link to="/forgot-password" className="font-semibold hover:underline">
            {m.sign_in_forgot()}
          </Link>
        </div>
        <StatefulButton
          type="submit"
          state={state}
          loadingText={m.sign_in_loading()}
          successText={m.sign_in_success()}
          errorText={m.common_retry()}
          icon={<HugeiconsIcon icon={ArrowRight01Icon} className="size-4" />}
          size="lg"
          className="w-full"
        >
          {m.sign_in_action()}
        </StatefulButton>
      </form>
    </AuthShell>
  );
}
