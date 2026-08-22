import { ArrowUpRight } from "lucide-react";
import { type FormEvent, useState } from "react";

import { StatefulButton, type ButtonState } from "@/components/motion/button";
import { Input } from "@/components/motion/input";
import { Turnstile } from "@/components/turnstile";
import { apiFetch } from "@/lib/api";
import { humanizeError } from "@/lib/errors";
import { isValidEmail } from "@/lib/forms";
import { getLocale, m } from "@/lib/i18n";

import { WAITLIST_SECTION_GRID, WaitlistEyebrow } from "./waitlist-content";

export function WaitlistForm() {
  const [email, setEmail] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [state, setState] = useState<ButtonState>("idle");
  const [message, setMessage] = useState("");
  const [emailError, setEmailError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setEmailError("");
    setMessage("");
    if (!isValidEmail(email)) {
      setState("error");
      setEmailError(m.error_invalid_email());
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
      await apiFetch<{ message: string }>("/waitlist", {
        method: "POST",
        body: JSON.stringify({ email, turnstileToken, locale: getLocale() }),
      });
      setState("success");
      setMessage(m.waitlist_success());
    } catch (error) {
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
            <Input
              aria-label={m.waitlist_email_label()}
              type="email"
              autoComplete="email"
              placeholder={m.waitlist_email_placeholder()}
              value={email}
              onChange={(value) => {
                setEmail(value);
                setEmailError("");
                if (state === "error") setState("idle");
              }}
              error={emailError}
              disabled={state === "loading" || state === "success"}
              className="min-w-0 flex-1 gap-0"
              classNames={{
                field:
                  "h-[58px] rounded-none border-white/20 bg-black/40 ring-0 focus-within:border-white/60 focus-within:ring-0",
                input:
                  "px-5 font-mono text-[13px] text-white caret-white placeholder:text-[#b8b8b2]",
                errorMessage: "px-0 font-mono text-[11px] text-red-200",
              }}
            />
            <StatefulButton
              type="submit"
              state={state}
              loadingText={m.waitlist_joining()}
              successText={m.waitlist_joined()}
              errorText={m.waitlist_try_again()}
              icon={<ArrowUpRight className="size-4" />}
              className="h-[58px] shrink-0 bg-[#f5f5f2] px-6 font-mono text-[11px] font-semibold tracking-[0.08em] text-black hover:bg-white sm:min-w-[190px]"
            >
              {m.waitlist_join()}
            </StatefulButton>
          </div>
          <Turnstile
            onSuccess={(token) => {
              setTurnstileToken(token);
              setMessage("");
              if (state === "error") setState("idle");
            }}
            theme="dark"
          />
          <p
            role={state === "error" ? "alert" : "status"}
            aria-live="polite"
            className={`mt-3 min-h-5 font-mono text-[11px] ${state === "error" ? "text-red-200" : "text-white/75"}`}
          >
            {message}
          </p>
        </form>
      </div>
    </section>
  );
}
