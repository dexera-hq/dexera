import { AuthShell } from "@/components/auth-shell";

import { RegisterForm } from "./register-form";
import { useRegistration } from "./use-registration";

export function RegisterPage() {
  const registration = useRegistration();

  return (
    <AuthShell
      statement="Build your edge around the signals that matter."
      caption="One workspace for sharper context, faster conviction, and decisions built to move."
      prompt="Already a member?"
      promptLink="Sign in"
      promptHref="/sign-in"
    >
      <RegisterForm registration={registration} />
    </AuthShell>
  );
}
