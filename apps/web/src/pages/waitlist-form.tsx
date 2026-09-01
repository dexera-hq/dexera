import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { StatefulButton, type ButtonState } from "@/components/beui/button";
import { Input } from "@/components/beui/input";
import { LiveMessage } from "@/components/live-message";
import { isCommittedEmailError } from "@/lib/api";
import { useApplicationApi } from "@/lib/application-api-service";
import { validateEmail } from "@/lib/contract-validation";
import { humanizeError } from "@/lib/errors";
import { getLocale, m } from "@/lib/i18n";
import { resetAdminWaitlist } from "@/lib/query-client";
import { ApplicationTurnstile } from "@/lib/turnstile-service";

import { WAITLIST_SECTION_GRID, WaitlistEyebrow } from "./waitlist-content";

export function WaitlistForm() {
  const api = useApplicationApi();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [state, setState] = useState<ButtonState>("idle");
  const [message, setMessage] = useState("");
  const [emailError, setEmailError] = useState("");
  const waitlistMutation = useMutation({
    mutationFn: (input: {
      email: string;
      turnstileToken: string;
      locale: ReturnType<typeof getLocale>;
    }) => api.joinWaitlist(input),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setEmailError("");
    setMessage("");
    const validationError = validateEmail(email);
    if (validationError) {
      setState("error");
      setEmailError(validationError);
      if (!turnstileToken) setMessage(m.error_security_required());
      return;
    }
    if (!turnstileToken) {
      setState("error");
      setMessage(m.error_security_required());
      return;
    }
    setState("loading");
    setMessage("");
    try {
      await waitlistMutation.mutateAsync({ email, turnstileToken, locale: getLocale() });
      setState("success");
      setMessage(m.waitlist_success());
      await resetAdminWaitlist(queryClient);
    } catch (error) {
      if (isCommittedEmailError(error)) {
        setState("success");
        setMessage(m.waitlist_email_delayed());
        await resetAdminWaitlist(queryClient);
        return;
      }
      setState("error");
      setMessage(humanizeError(error));
    }
  }

  return (
    <section id="join" className={WAITLIST_SECTION_GRID}>
      <div className="lg:col-span-7">
        <WaitlistEyebrow label={m.waitlist_early_access_label()} />
        <h2 className="font-condensed text-[clamp(2.6rem,5.4vw,5rem)] font-extrabold uppercase leading-[0.88] tracking-[-0.015em]">
          {m.waitlist_closing_heading()}
        </h2>
        <p className="mt-6 max-w-[560px] text-[17px] leading-relaxed text-white/90 sm:text-[19px]">
          {m.waitlist_closing_body()}
        </p>
        <form onSubmit={submit} className="mt-6 max-w-[650px]" noValidate>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <div data-invalid={Boolean(emailError)} className="min-w-0 flex-1 space-y-2">
              <Input
                id="waitlist-email"
                aria-label={m.waitlist_email_label()}
                aria-invalid={Boolean(emailError) || undefined}
                aria-describedby={emailError ? "waitlist-email-error" : undefined}
                type="email"
                autoComplete="email"
                placeholder={m.waitlist_email_placeholder()}
                value={email}
                onChange={(value) => {
                  setEmail(value);
                  setEmailError("");
                  if (state === "error") setState("idle");
                }}
                disabled={state === "loading" || state === "success"}
                className="font-mono"
                classNames={{ field: "h-12 bg-card/10 backdrop-blur-sm" }}
              />
              <LiveMessage
                id="waitlist-email-error"
                role="alert"
                className="font-mono text-xs text-destructive"
              >
                {emailError}
              </LiveMessage>
            </div>
            <StatefulButton
              type="submit"
              state={state}
              loadingText={m.waitlist_joining()}
              successText={m.waitlist_joined()}
              errorText={m.waitlist_try_again()}
              icon={<HugeiconsIcon icon={ArrowUpRight01Icon} className="size-4" />}
              size="lg"
              className="shrink-0 font-mono text-[11px] tracking-[0.08em] sm:min-w-[190px]"
            >
              {m.waitlist_join()}
            </StatefulButton>
          </div>
          <ApplicationTurnstile
            onSuccess={(token) => {
              setTurnstileToken(token);
              setMessage("");
              if (state === "error") setState("idle");
            }}
            theme="dark"
          />
          <LiveMessage
            role={state === "error" ? "alert" : "status"}
            className={`mt-3 min-h-5 font-mono text-[11px] ${state === "error" ? "text-destructive" : "text-muted-foreground"}`}
          >
            {message}
          </LiveMessage>
        </form>
      </div>
    </section>
  );
}
