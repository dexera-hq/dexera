import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { AuthHeading, AuthShell, authInputClassNames } from "@/components/auth-shell";
import { Button, StatefulButton, type ButtonState } from "@/components/motion/button";
import { Input } from "@/components/motion/input";
import { authClient } from "@/lib/auth-client";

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
      setPasswordError("Use at least eight characters.");
      setMessage(token ? "" : "This reset link is invalid.");
      return;
    }
    if (!token) {
      setState("error");
      setPasswordError("");
      setMessage("This reset link is invalid.");
      return;
    }
    setState("loading");
    setPasswordError("");
    setMessage("");
    const result = await authClient.resetPassword({ newPassword: password, token });
    if (result.error) {
      setState("error");
      setMessage(result.error.message ?? "This reset link is invalid or expired.");
      return;
    }
    setState("success");
    window.setTimeout(() => navigate("/sign-in", { replace: true }), 900);
  }

  return (
    <AuthShell
      statement="A secure reset. Then back to what moves."
      caption="Your other active sessions are revoked when the password changes."
      prompt="Back to access?"
      promptLink="Sign in"
      promptHref="/sign-in"
    >
      <form onSubmit={submit} className="flex w-full max-w-[420px] flex-col gap-5" noValidate>
        <AuthHeading
          eyebrow="SECURE RESET"
          title="Choose a new password"
          description="Use at least eight characters for your new Dexera password."
        />
        <Input
          label="New password"
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          placeholder="At least 8 characters"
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
              aria-label={showPassword ? "Hide password" : "Show password"}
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
          loadingText="Updating"
          successText="Password updated"
          errorText="Try again"
          icon={<ArrowRight className="size-4" />}
          className="h-14 w-full bg-[#050505] text-[#f5f5f2]"
        >
          Update password
        </StatefulButton>
      </form>
    </AuthShell>
  );
}
