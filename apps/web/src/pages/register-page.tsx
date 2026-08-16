import { AuthShell } from "@/components/auth-shell";
import { m } from "@/lib/i18n";

import { RegisterForm } from "./register-form";
import { useRegistration } from "./use-registration";

export function RegisterPage() {
  const registration = useRegistration();

  return (
    <AuthShell
      statement={m.register_statement()}
      caption={m.register_caption()}
      prompt={m.register_prompt()}
      promptLink={m.register_sign_in()}
      promptHref="/sign-in"
    >
      <RegisterForm registration={registration} />
    </AuthShell>
  );
}
