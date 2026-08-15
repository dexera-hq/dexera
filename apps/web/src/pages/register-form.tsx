import { ArrowRight, Eye, EyeOff } from "lucide-react";

import { AuthHeading, authInputClassNames, DisabledGoogleButton } from "@/components/auth-shell";
import { StatefulButton } from "@/components/motion/button";
import { Checkbox } from "@/components/motion/checkbox";
import { Input } from "@/components/motion/input";
import { Turnstile } from "@/components/turnstile";

import type { RegistrationController } from "./use-registration";

export function RegisterForm({ registration }: { registration: RegistrationController }) {
  const {
    completeTurnstile,
    email,
    errors,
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
    submit,
    terms,
    togglePassword,
  } = registration;

  return (
    <form onSubmit={submit} className="flex w-full max-w-[420px] flex-col gap-4" noValidate>
      <AuthHeading
        eyebrow="JOIN DEXERA"
        title="Create your account"
        description={
          invitation?.valid
            ? `Your ${invitation.role ?? "member"} access is ready. This invitation verifies your email.`
            : "Set up your workspace and start turning market movement into context."
        }
      />
      <DisabledGoogleButton />
      {invalidInvitation ? (
        <p
          role="alert"
          className="border border-destructive/30 bg-destructive/5 p-3 text-[13px] text-destructive"
        >
          This invitation is invalid, expired, or has already been used. Ask an administrator for a
          new link.
        </p>
      ) : null}
      <Input
        label="Full name"
        autoComplete="name"
        placeholder="Alex Morgan"
        value={name}
        onChange={setName}
        error={errors.name}
        classNames={authInputClassNames}
      />
      <Input
        label="Work email"
        type="email"
        autoComplete="email"
        placeholder="name@company.com"
        value={email}
        onChange={setEmail}
        error={errors.email}
        disabled={Boolean(invitation?.valid)}
        classNames={authInputClassNames}
      />
      <Input
        label="Create password"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        placeholder="At least 8 characters"
        value={password}
        onChange={setPassword}
        error={errors.password}
        classNames={authInputClassNames}
        rightIcon={
          <button
            type="button"
            onClick={togglePassword}
            aria-label={showPassword ? "Hide password" : "Show password"}
          >
            {showPassword ? <EyeOff /> : <Eye />}
          </button>
        }
      />
      <div className="flex flex-col gap-1.5">
        <Checkbox
          checked={terms}
          onCheckedChange={setTerms}
          label="I agree to the Terms of Service and Privacy Policy."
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
          role={state === "error" ? "alert" : "status"}
          className={`text-[12px] ${state === "error" ? "text-destructive" : "text-[#6d6d67]"}`}
        >
          {message}
        </p>
      ) : null}
      <StatefulButton
        type="submit"
        state={state}
        disabled={invalidInvitation}
        loadingText="Creating account"
        successText="Account created"
        errorText="Try again"
        icon={<ArrowRight className="size-4" />}
        className="h-14 w-full bg-[#050505] text-[14px] text-[#f5f5f2]"
      >
        Create account
      </StatefulButton>
    </form>
  );
}
