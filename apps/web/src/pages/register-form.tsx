import { ArrowRight, Eye, EyeOff } from "lucide-react";

import { AuthHeading, authInputClassNames, GoogleAuthButton } from "@/components/auth-shell";
import { Button, StatefulButton } from "@/components/motion/button";
import { Checkbox } from "@/components/motion/checkbox";
import { Input } from "@/components/motion/input";
import { Turnstile } from "@/components/turnstile";
import { m } from "@/lib/i18n";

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

  return (
    <form onSubmit={submit} className="flex w-full max-w-[420px] flex-col gap-4" noValidate>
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
      <Input
        label={m.auth_full_name()}
        autoComplete="name"
        placeholder={m.auth_name_placeholder()}
        value={name}
        onChange={setName}
        error={errors.name}
        classNames={authInputClassNames}
      />
      <Input
        label={m.auth_work_email()}
        type="email"
        autoComplete="email"
        placeholder={m.auth_email_placeholder()}
        value={email}
        onChange={setEmail}
        error={errors.email}
        disabled={Boolean(invitation?.valid)}
        classNames={authInputClassNames}
      />
      <Input
        label={m.register_password()}
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        placeholder={m.auth_password_minimum()}
        value={password}
        onChange={setPassword}
        error={errors.password}
        classNames={authInputClassNames}
        rightIcon={
          <Button
            variant="ghost"
            size="icon"
            onClick={togglePassword}
            aria-label={showPassword ? m.auth_hide_password() : m.auth_show_password()}
            className="size-11 rounded-none"
          >
            {showPassword ? <EyeOff /> : <Eye />}
          </Button>
        }
      />
      <div className="flex flex-col gap-1.5">
        <Checkbox
          checked={terms}
          onCheckedChange={setTerms}
          label={m.auth_terms()}
          {...(errors.terms ? { "aria-describedby": "terms-error" } : {})}
        />
        {errors.terms ? (
          <p id="terms-error" role="alert" className="text-xs text-destructive">
            {errors.terms}
          </p>
        ) : null}
      </div>
      <Turnstile onSuccess={completeTurnstile} />
      {message ? (
        <p
          role={hasError ? "alert" : "status"}
          className={`text-[12px] ${hasError ? "text-destructive" : "text-[#6d6d67]"}`}
        >
          {message}
        </p>
      ) : null}
      <StatefulButton
        type="submit"
        state={state}
        disabled={invalidInvitation}
        loadingText={m.register_loading()}
        successText={m.register_success()}
        errorText={m.common_retry()}
        icon={<ArrowRight className="size-4" />}
        className="h-14 w-full bg-[#050505] text-[14px] text-[#f5f5f2]"
      >
        {m.register_action()}
      </StatefulButton>
    </form>
  );
}
