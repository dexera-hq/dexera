import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { AuthHeading, AuthShell } from "@/components/auth-shell";
import { StatefulButton, type ButtonState } from "@/components/beui/button";
import { Input } from "@/components/beui/input";
import { FormField } from "@/components/form-field";
import { LiveMessage } from "@/components/live-message";
import { useAuthenticationServices } from "@/lib/authentication-service";
import { validateEmail } from "@/lib/contract-validation";
import { localizeHref, m } from "@/lib/i18n";

export function ForgotPasswordPage() {
  const authentication = useAuthenticationServices();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<ButtonState>("idle");
  const [message, setMessage] = useState("");
  const [emailError, setEmailError] = useState("");
  const resetRequestMutation = useMutation({
    mutationFn: (input: Parameters<typeof authentication.requestPasswordReset>[0]) =>
      authentication.requestPasswordReset(input),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const validationError = validateEmail(email);
    if (validationError) {
      setEmailError(validationError);
      setMessage("");
      setState("error");
      return;
    }
    setState("loading");
    setEmailError("");
    const result = await resetRequestMutation.mutateAsync({
      email,
      redirectTo: new URL(localizeHref("/reset-password"), window.location.origin).href,
    });
    setState(result.error ? "error" : "success");
    setMessage(m.forgot_message());
  }

  return (
    <AuthShell
      statement={m.forgot_statement()}
      caption={m.forgot_caption()}
      prompt={m.forgot_prompt()}
      promptLink={m.register_sign_in()}
      promptHref="/sign-in"
    >
      <form onSubmit={submit} className="flex w-full max-w-[420px] flex-col gap-5" noValidate>
        <AuthHeading
          eyebrow={m.forgot_eyebrow()}
          title={m.forgot_title()}
          description={m.forgot_description()}
        />
        <FormField id="forgot-email" label={m.auth_email()} error={emailError}>
          <Input
            id="forgot-email"
            type="email"
            autoComplete="email"
            placeholder={m.auth_email_placeholder()}
            value={email}
            onChange={(value) => {
              setEmail(value);
              setEmailError("");
              if (state === "error") setState("idle");
            }}
            aria-invalid={Boolean(emailError) || undefined}
            aria-describedby={emailError ? "forgot-email-error" : undefined}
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
          loadingText={m.forgot_loading()}
          successText={m.forgot_success()}
          errorText={m.common_retry()}
          icon={<HugeiconsIcon icon={ArrowRight01Icon} className="size-4" />}
          size="lg"
          className="w-full"
        >
          {m.forgot_action()}
        </StatefulButton>
      </form>
    </AuthShell>
  );
}
