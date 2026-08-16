import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { AuthHeading, AuthShell, authInputClassNames } from "@/components/auth-shell";
import { Button, StatefulButton, type ButtonState } from "@/components/motion/button";
import { Input } from "@/components/motion/input";
import { authClient } from "@/lib/auth-client";
import { humanizeAuthError } from "@/lib/errors";
import { m } from "@/lib/i18n";

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [state, setState] = useState<ButtonState>("idle");
  const [message, setMessage] = useState("");
  const [passwordError, setPasswordError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password.length < 8) {
      setState("error");
      setPasswordError(m.auth_invalid_password());
      setMessage(token ? "" : m.reset_invalid());
      return;
    }
    if (!token) {
      setState("error");
      setPasswordError("");
      setMessage(m.reset_invalid());
      return;
    }
    setState("loading");
    setPasswordError("");
    setMessage("");
    const result = await authClient.resetPassword({ newPassword: password, token });
    if (result.error) {
      setState("error");
      setMessage(humanizeAuthError(result.error, m.reset_expired));
      return;
    }
    setState("success");
    window.setTimeout(() => navigate("/sign-in", { replace: true }), 900);
  }

  return (
    <AuthShell
      statement={m.reset_statement()}
      caption={m.reset_caption()}
      prompt={m.reset_prompt()}
      promptLink={m.register_sign_in()}
      promptHref="/sign-in"
    >
      <form onSubmit={submit} className="flex w-full max-w-[420px] flex-col gap-5" noValidate>
        <AuthHeading
          eyebrow={m.reset_eyebrow()}
          title={m.reset_title()}
          description={m.reset_description()}
        />
        <Input
          label={m.reset_new_password()}
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          placeholder={m.auth_password_minimum()}
          value={password}
          onChange={(value) => {
            setPassword(value);
            setPasswordError("");
            if (state === "error") setState("idle");
          }}
          error={passwordError}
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
        />
        {message ? (
          <p
            role={state === "error" ? "alert" : "status"}
            className={`text-[13px] ${state === "error" ? "text-destructive" : "text-[#6d6d67]"}`}
          >
            {message}
          </p>
        ) : null}
        <StatefulButton
          type="submit"
          state={state}
          loadingText={m.reset_loading()}
          successText={m.reset_success()}
          errorText={m.common_retry()}
          icon={<ArrowRight className="size-4" />}
          className="h-14 w-full bg-[#050505] text-[#f5f5f2]"
        >
          {m.reset_action()}
        </StatefulButton>
      </form>
    </AuthShell>
  );
}
