import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import EyeIcon from "@hugeicons/core-free-icons/EyeIcon";
import EyeOffIcon from "@hugeicons/core-free-icons/EyeOffIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { AuthHeading, AuthShell } from "@/components/auth-shell";
import { StatefulButton, type ButtonState } from "@/components/beui/button";
import { Input } from "@/components/beui/input";
import { FormField } from "@/components/form-field";
import { LiveMessage } from "@/components/live-message";
import { useAuthenticationServices } from "@/lib/authentication-service";
import { validatePassword } from "@/lib/contract-validation";
import { humanizeAuthError } from "@/lib/errors";
import { m } from "@/lib/i18n";
import { clearPrivateQueries } from "@/lib/query-client";

export function ResetPasswordPage() {
  const authentication = useAuthenticationServices();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [state, setState] = useState<ButtonState>("idle");
  const [message, setMessage] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const resetMutation = useMutation({
    mutationFn: (input: Parameters<typeof authentication.resetPassword>[0]) =>
      authentication.resetPassword(input),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const validationError = validatePassword(password);
    if (validationError) {
      setState("error");
      setPasswordError(validationError);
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
    const result = await resetMutation.mutateAsync({ newPassword: password, token });
    if (result.error) {
      setState("error");
      setMessage(humanizeAuthError(result.error, m.reset_expired));
      return;
    }
    await clearPrivateQueries(queryClient);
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
        <FormField id="reset-password" label={m.reset_new_password()} error={passwordError}>
          <Input
            id="reset-password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            placeholder={m.auth_password_minimum()}
            value={password}
            onChange={(value) => {
              setPassword(value);
              setPasswordError("");
              if (state === "error") setState("idle");
            }}
            aria-invalid={Boolean(passwordError) || undefined}
            aria-describedby={passwordError ? "reset-password-error" : undefined}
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
        <LiveMessage
          role={state === "error" ? "alert" : "status"}
          className={state === "error" ? "text-destructive" : undefined}
        >
          {message}
        </LiveMessage>
        <StatefulButton
          type="submit"
          state={state}
          loadingText={m.reset_loading()}
          successText={m.reset_success()}
          errorText={m.common_retry()}
          icon={<HugeiconsIcon icon={ArrowRight01Icon} className="size-4" />}
          size="lg"
          className="w-full"
        >
          {m.reset_action()}
        </StatefulButton>
      </form>
    </AuthShell>
  );
}
