import { ArrowRight, Eye, EyeOff } from "lucide-react";
import type { FormEvent } from "react";

import { AnimatedMessage } from "@/components/animated-message";
import { AuthHeading, GoogleAuthButton } from "@/components/auth-shell";
import { FormField } from "@/components/form-field";
import { StatefulButton } from "@/components/stateful-button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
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
    showPassword,
    state,
    startGoogleRegistration,
    submit,
    terms,
    togglePassword,
  } = registration;
  const hasError = state === "error" || googleState === "error";

  function submitForm(event: FormEvent) {
    event.preventDefault();
    void submit();
  }

  return (
    <form onSubmit={submitForm} className="flex w-full max-w-[420px] flex-col gap-4" noValidate>
      <AuthHeading
        eyebrow={m.register_eyebrow()}
        title={m.register_title()}
        description={
          invitation?.valid ? m.register_invited_description() : m.register_description()
        }
      />
      <GoogleAuthButton
        state={googleState}
        disabled={invalidInvitation}
        onClick={() => void startGoogleRegistration()}
      />
      {invalidInvitation ? (
        <p
          role="alert"
          className="border border-destructive/30 bg-destructive/5 p-3 text-[13px] text-destructive"
        >
          {m.error_invalid_invitation()}
        </p>
      ) : null}
      <FormField id="register-name" label={m.auth_full_name()} error={errors.name}>
        <Input
          id="register-name"
          autoComplete="name"
          placeholder={m.auth_name_placeholder()}
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={Boolean(errors.name) || undefined}
          aria-describedby={errors.name ? "register-name-error" : undefined}
        />
      </FormField>
      <FormField id="register-email" label={m.auth_work_email()} error={errors.email}>
        <Input
          id="register-email"
          type="email"
          autoComplete="email"
          placeholder={m.auth_email_placeholder()}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={Boolean(errors.email) || undefined}
          aria-describedby={errors.email ? "register-email-error" : undefined}
          disabled={Boolean(invitation?.valid)}
        />
      </FormField>
      <FormField id="register-password" label={m.register_password()} error={errors.password}>
        <InputGroup>
          <InputGroupInput
            id="register-password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            placeholder={m.auth_password_minimum()}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={Boolean(errors.password) || undefined}
            aria-describedby={errors.password ? "register-password-error" : undefined}
          />
          <InputGroupButton
            onClick={togglePassword}
            aria-label={showPassword ? m.auth_hide_password() : m.auth_show_password()}
            size="icon-sm"
          >
            {showPassword ? <EyeOff /> : <Eye />}
          </InputGroupButton>
        </InputGroup>
      </FormField>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Checkbox
            id="terms"
            checked={terms}
            onCheckedChange={(checked) => setTerms(checked === true)}
            aria-describedby={errors.terms ? "terms-error" : undefined}
            aria-invalid={Boolean(errors.terms) || undefined}
          />
          <Label htmlFor="terms">{m.auth_terms()}</Label>
        </div>
        <AnimatedMessage id="terms-error" role="alert" className="text-destructive">
          {errors.terms}
        </AnimatedMessage>
      </div>
      <ApplicationTurnstile onSuccess={completeTurnstile} />
      <AnimatedMessage
        role={hasError ? "alert" : "status"}
        className={hasError ? "text-destructive" : undefined}
      >
        {message}
      </AnimatedMessage>
      <StatefulButton
        type="submit"
        state={state}
        disabled={invalidInvitation}
        loadingText={m.register_loading()}
        successText={m.register_success()}
        errorText={m.common_retry()}
        icon={<ArrowRight className="size-4" />}
        size="lg"
        className="w-full"
      >
        {m.register_action()}
      </StatefulButton>
    </form>
  );
}
