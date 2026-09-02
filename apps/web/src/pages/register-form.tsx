import { useState } from "react";

import { AuthHeading, GoogleAuthButton } from "@/components/auth-shell";
import { SignUpForm, type SignUpErrors } from "@/components/beui/signup-form";
import { validateEmail, validatePassword } from "@/lib/contract-validation";
import { m } from "@/lib/i18n";
import { ApplicationTurnstile } from "@/lib/turnstile-service";

import type { RegistrationController } from "./use-registration";

export function RegisterForm({ registration }: { registration: RegistrationController }) {
  const {
    completeTurnstile,
    email,
    errors,
    googleState,
    invitation,
    invalidInvitation,
    message,
    name,
    password,
    setEmail,
    setName,
    setPassword,
    setTerms,
    state,
    startGoogleRegistration,
    submit,
    terms,
  } = registration;
  const [confirmPassword, setConfirmPassword] = useState("");

  return (
    <div className="flex w-full max-w-[640px] flex-col gap-3">
      <AuthHeading
        eyebrow={m.register_eyebrow()}
        title={m.register_title()}
        description={
          invitation?.valid ? m.register_invited_description() : m.register_description()
        }
      />
      <SignUpForm
        values={{ name, email, password, confirmPassword, terms }}
        onValuesChange={(values) => {
          if (values.name !== name) setName(values.name);
          if (values.email !== email) setEmail(values.email);
          if (values.password !== password) setPassword(values.password);
          if (values.confirmPassword !== confirmPassword) {
            setConfirmPassword(values.confirmPassword);
          }
          if (values.terms !== terms) setTerms(values.terms);
        }}
        validate={(values): SignUpErrors => {
          const next: SignUpErrors = {};
          if (!values.name.trim()) next.name = m.auth_invalid_name();
          const emailError = validateEmail(values.email);
          if (emailError) next.email = emailError;
          const passwordError = validatePassword(values.password);
          if (passwordError) next.password = passwordError;
          if (!values.confirmPassword) {
            next.confirmPassword = m.register_confirm_password_required();
          } else if (values.confirmPassword !== values.password) {
            next.confirmPassword = m.register_password_mismatch();
          }
          if (!values.terms) next.terms = m.auth_accept_terms();
          if (errors.name) next.name = errors.name;
          if (errors.email) next.email = errors.email;
          if (errors.password) next.password = errors.password;
          if (errors.terms) next.terms = errors.terms;
          return next;
        }}
        externalErrors={errors}
        onSubmit={() => submit()}
        status={state}
        disabled={invalidInvitation}
        emailDisabled={Boolean(invitation?.valid)}
        title={null}
        description={null}
        submitLabel={m.register_action()}
        {...(invalidInvitation
          ? { errorMessage: m.error_invalid_invitation() }
          : message
            ? { errorMessage: message }
            : {})}
        copy={{
          nameLabel: m.auth_full_name(),
          namePlaceholder: m.auth_name_placeholder(),
          emailLabel: m.auth_work_email(),
          emailPlaceholder: m.auth_email_placeholder(),
          passwordLabel: m.register_password(),
          passwordPlaceholder: m.auth_password_minimum(),
          confirmPasswordLabel: m.register_confirm_password(),
          confirmPasswordPlaceholder: m.register_confirm_password_placeholder(),
          termsLabel: m.auth_terms(),
          showPasswordLabel: m.auth_show_password(),
          hidePasswordLabel: m.auth_hide_password(),
          strengthLabel: m.register_strength_label(),
          strengthLevels: [
            m.register_strength_too_short(),
            m.register_strength_weak(),
            m.register_strength_fair(),
            m.register_strength_good(),
            m.register_strength_strong(),
          ],
          loadingLabel: m.register_loading(),
          successLabel: m.register_success(),
          errorLabel: m.common_retry(),
        }}
        beforeSubmit={<ApplicationTurnstile onSuccess={completeTurnstile} />}
        className="max-w-none gap-3 border-0 bg-transparent p-0"
        classNames={{
          fields: "lg:grid lg:grid-cols-2 lg:gap-x-4 lg:gap-y-0",
        }}
      />
      <GoogleAuthButton
        state={googleState}
        disabled={invalidInvitation}
        onClick={() => void startGoogleRegistration()}
      />
    </div>
  );
}
