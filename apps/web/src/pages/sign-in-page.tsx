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
import { isValidEmail } from "@/lib/forms";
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
        callbackURL: `${origin}/`,
        errorCallbackURL: `${origin}/sign-in`,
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
    const nextErrors: SignInErrors = { email: "", password: "" };
    if (!isValidEmail(email)) nextErrors.email = "Enter a valid email address.";
    if (!password) nextErrors.password = "Enter your password.";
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
      setErrors({ email: "", password: result.error.message ?? "Unable to sign in." });
      return;
    }
    setState("success");
    await refresh();
    navigate("/", { replace: true });
  }

  return (
    <AuthShell
      statement="The market moves fast. Your intelligence should move faster."
      caption="Return to your Dexera workspace and pick up where the signal left off."
      prompt="New to Dexera?"
      promptLink="Create account"
      promptHref="/register"
    >
      <form onSubmit={submit} className="flex w-full max-w-[420px] flex-col gap-5" noValidate>
        <AuthHeading
          eyebrow="WELCOME BACK"
          title="Sign in to Dexera"
          description="Access the market intelligence built around how you move."
        />
        <GoogleAuthButton state={googleState} onClick={() => void continueWithGoogle()} />
        {message ? (
          <p role="alert" className="text-[13px] text-destructive">
            {message}
          </p>
        ) : null}
        <Input
          label="Email address"
          type="email"
          autoComplete="email"
          placeholder="name@company.com"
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
          label="Password"
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          placeholder="Enter your password"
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
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="size-11 rounded-none"
            >
              {showPassword ? <EyeOff /> : <Eye />}
            </Button>
          }
          required
        />
        <div className="flex items-center justify-between text-[13px]">
          <Checkbox checked={rememberMe} onCheckedChange={setRememberMe} label="Remember me" />
          <Link to="/forgot-password" className="font-semibold hover:underline">
            Forgot password?
          </Link>
        </div>
        <StatefulButton
          type="submit"
          state={state}
          loadingText="Signing in"
          successText="Signed in"
          errorText="Try again"
          icon={<ArrowRight className="size-4" />}
          className="h-14 w-full bg-[#050505] text-[14px] text-[#f5f5f2]"
        >
          Sign in
        </StatefulButton>
      </form>
    </AuthShell>
  );
}
