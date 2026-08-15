import { ArrowRight } from "lucide-react";
import { type FormEvent, useState } from "react";

import { AuthHeading, AuthShell, authInputClassNames } from "@/components/auth-shell";
import { StatefulButton, type ButtonState } from "@/components/motion/button";
import { Input } from "@/components/motion/input";
import { authClient } from "@/lib/auth-client";
import { isValidEmail } from "@/lib/forms";

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<ButtonState>("idle");
  const [message, setMessage] = useState("");
  const [emailError, setEmailError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!isValidEmail(email)) {
      setEmailError("Enter a valid email address.");
      setMessage("");
      setState("error");
      return;
    }
    setState("loading");
    setEmailError("");
    const result = await authClient.requestPasswordReset({
      email,
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setState(result.error ? "error" : "success");
    setMessage("If that account exists, a reset link will arrive shortly.");
  }

  return (
    <AuthShell
      statement="Return to the signal without losing the thread."
      caption="Secure recovery keeps your workspace and market context protected."
      prompt="Remembered it?"
      promptLink="Sign in"
      promptHref="/sign-in"
    >
      <form onSubmit={submit} className="flex w-full max-w-[420px] flex-col gap-5" noValidate>
        <AuthHeading
          eyebrow="ACCOUNT RECOVERY"
          title="Reset your password"
          description="Enter your account email and we’ll send a private reset link."
        />
        <Input
          label="Email address"
          type="email"
          autoComplete="email"
          placeholder="name@company.com"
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
          loadingText="Sending link"
          successText="Link sent"
          errorText="Try again"
          icon={<ArrowRight className="size-4" />}
          className="h-14 w-full bg-[#050505] text-[#f5f5f2]"
        >
          Send reset link
        </StatefulButton>
      </form>
    </AuthShell>
  );
}
