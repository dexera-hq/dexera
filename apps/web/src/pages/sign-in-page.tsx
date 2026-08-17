import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import {
  AuthHeading,
  AuthShell,
  authInputClassNames,
  GoogleAuthButton,
} from "@/components/auth-shell";
import { Button, StatefulButton, type ButtonState } from "@/components/motion/button";
import { Checkbox } from "@/components/motion/checkbox";
import { Input } from "@/components/motion/input";
import { useAccess } from "@/lib/access-context";
import { authClient } from "@/lib/auth-client";
import { humanizeAuthError } from "@/lib/errors";
import { isValidEmail } from "@/lib/forms";
import { localizeHref, m } from "@/lib/i18n";
import { getOAuthError } from "@/lib/oauth-errors";

type SignInErrors = {
  email: string;
  password: string;
};

export function SignInPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { refresh } = useAccess();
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

  async function continueWithGoogle() {
    setGoogleState("loading");
    setMessage("");
    const origin = window.location.origin;
    try {
      const result = await authClient.signIn.social({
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
    if (!isValidEmail(email)) nextErrors.email = m.error_invalid_email();
    if (!password) nextErrors.password = m.sign_in_password_required();
    if (Object.values(nextErrors).some(Boolean)) {
      setErrors(nextErrors);
      setState("error");
      return;
    }
    setState("loading");
    setErrors({ email: "", password: "" });
    const result = await authClient.signIn.email({ email, password, rememberMe });
    if (result.error) {
      setState("error");
      setErrors({ email: "", password: humanizeAuthError(result.error) });
      return;
    }
    setState("success");
    await refresh();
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
        {message ? (
          <p role="alert" className="text-[13px] text-destructive">
            {message}
          </p>
        ) : null}
        <Input
          label={m.auth_email()}
          type="email"
          autoComplete="email"
          placeholder={m.auth_email_placeholder()}
          value={email}
          onChange={(value) => {
            setEmail(value);
            setErrors((current) => ({ ...current, email: "" }));
            if (state === "error") setState("idle");
          }}
          error={errors.email}
          classNames={authInputClassNames}
          required
        />
        <Input
          label={m.auth_password()}
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          placeholder={m.auth_password_placeholder()}
          value={password}
          onChange={(value) => {
            setPassword(value);
            setErrors((current) => ({ ...current, password: "" }));
            if (state === "error") setState("idle");
          }}
          error={errors.password}
          classNames={authInputClassNames}
          rightIcon={
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setShowPassword((current) => !current)}
              aria-label={showPassword ? m.auth_hide_password() : m.auth_show_password()}
              className="size-11 rounded-none"
            >
              {showPassword ? <EyeOff /> : <Eye />}
            </Button>
          }
          required
        />
        <div className="flex items-center justify-between text-[13px]">
          <Checkbox
            checked={rememberMe}
            onCheckedChange={setRememberMe}
            label={m.sign_in_remember()}
          />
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
          icon={<ArrowRight className="size-4" />}
          className="h-14 w-full bg-[#050505] text-[14px] text-[#f5f5f2]"
        >
          {m.sign_in_action()}
        </StatefulButton>
      </form>
    </AuthShell>
  );
}
