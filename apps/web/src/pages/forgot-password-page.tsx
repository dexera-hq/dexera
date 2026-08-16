import { ArrowRight } from "lucide-react";
import { type FormEvent, useState } from "react";

import { AuthHeading, AuthShell, authInputClassNames } from "@/components/auth-shell";
import { StatefulButton, type ButtonState } from "@/components/motion/button";
import { Input } from "@/components/motion/input";
import { authClient } from "@/lib/auth-client";
import { isValidEmail } from "@/lib/forms";
import { localizeHref, m } from "@/lib/i18n";

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<ButtonState>("idle");
  const [message, setMessage] = useState("");
  const [emailError, setEmailError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!isValidEmail(email)) {
      setEmailError(m.error_invalid_email());
      setMessage("");
      setState("error");
      return;
    }
    setState("loading");
    setEmailError("");
    const result = await authClient.requestPasswordReset({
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
        <Input
          label={m.auth_email()}
          type="email"
          autoComplete="email"
          placeholder={m.auth_email_placeholder()}
          value={email}
          onChange={(value) => {
            setEmail(value);
            setEmailError("");
            if (state === "error") setState("idle");
          }}
          error={emailError}
          classNames={authInputClassNames}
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
          loadingText={m.forgot_loading()}
          successText={m.forgot_success()}
          errorText={m.common_retry()}
          icon={<ArrowRight className="size-4" />}
          className="h-14 w-full bg-[#050505] text-[#f5f5f2]"
        >
          {m.forgot_action()}
        </StatefulButton>
      </form>
    </AuthShell>
  );
}
